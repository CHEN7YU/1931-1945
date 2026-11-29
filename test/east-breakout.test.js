import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceEncirclement, createEncirclement, recordEncirclementEscape, EAST_BREAKOUT,registerBreakoutStrength,crossedEastGate } from '../src/encirclement.js';

function fixture(count) {
  const unit = { id: 'enemy', team: 'enemy', type: 'infantry', active: true,
    members: Array.from({ length: count }, (_, index) => ({ id: `soldier-${index}`, health: 100 })) };
  const points = ['A', 'B', 'C'].map(id => ({ id, owner: 'friendly' }));
  const match = createEncirclement(), formations = [unit];
  advanceEncirclement(match, points, formations);
  return { match, formations, points, members: unit.members };
}
test('the phase-entry denominator is fixed and integer thresholds allow at most one third to escape', () => {
  for (let count = 1; count <= 40; count++) {
    const f = fixture(count), required = Math.ceil(count * 2 / 3), allowed = Math.floor(count / 3);
    assert.equal(f.match.breakout.strength, count);
    assert.equal(f.match.breakout.requiredKills, required);
    assert.equal(f.match.breakout.escapeLimit, allowed);
    for (const member of f.members.slice(0, required - 1)) member.health = 0;
    assert.equal(advanceEncirclement(f.match, f.points, f.formations), null);
    f.members[required - 1].health = 0;
    assert.equal(advanceEncirclement(f.match, f.points, f.formations), count===required?'friendly':null);
    assert.equal(f.match.breakout.strength, count);
    if(count!==required){
      assert.equal(f.match.breakout.objectiveStatus,'achieved');
      for(const member of f.members.slice(required))member.health=0;
      assert.equal(advanceEncirclement(f.match,f.points,f.formations),'friendly');
    }
  }
});
test('only an eastward crossing through the C gate aperture qualifies for a later escape',()=>{
  assert.equal(crossedEastGate({x:55,y:0,z:3},{x:57,y:0,z:3}),true);
  assert.equal(crossedEastGate({x:55,y:0,z:12},{x:57,y:0,z:12}),false);
  assert.equal(crossedEastGate({x:57,y:0,z:3},{x:55,y:0,z:3}),false);
  assert.equal(crossedEastGate({x:60,y:0,z:3},{x:63,y:0,z:3}),false);
  assert.equal(crossedEastGate({x:55,y:8,z:3},{x:57,y:8,z:3}),false);
});
test('the defense countdown grants twenty simulated seconds from phase entry before the mass charge', () => {
  const f = fixture(70);
  advanceEncirclement(f.match, f.points, f.formations, 19.99);
  assert.equal(f.match.breakout.stage, 'regroup');
  const frozen = f.match.breakout.elapsed;
  advanceEncirclement(f.match, f.points, f.formations, 0);
  assert.equal(f.match.breakout.elapsed, frozen);
  advanceEncirclement(f.match, f.points, f.formations, .01);
  assert.equal(f.match.breakout.stage, 'breakout');
  assert.equal(f.match.breakout.strength,70);
  assert.equal(f.match.breakout.requiredKills,47);
});
test('escaped enemies are never counted as killed and passing the allowed escape count loses the blocking mission', () => {
  const f = fixture(30);
  for (const member of f.members.slice(0, 10)) assert.equal(recordEncirclementEscape(f.match, member.id), true);
  assert.equal(advanceEncirclement(f.match, f.points, f.formations), null);
  assert.equal(f.match.breakout.killed, 0);
  assert.equal(recordEncirclementEscape(f.match, f.members[0].id), false);
  assert.equal(recordEncirclementEscape(f.match, 'untracked-aircraft'), false);
  assert.equal(recordEncirclementEscape(f.match, f.members[10].id), true);
  assert.equal(advanceEncirclement(f.match, f.points, f.formations), null);
  assert.equal(f.match.breakout.objectiveStatus,'failed');
  for(const member of f.members.slice(11))member.health=0;
  assert.equal(advanceEncirclement(f.match,f.points,f.formations),'enemy');
  const victory = fixture(30);
  for (const member of victory.members.slice(0, 10)) recordEncirclementEscape(victory.match, member.id);
  for (const member of victory.members.slice(10)) member.health = 0;
  assert.equal(advanceEncirclement(victory.match, victory.points, victory.formations), 'friendly');
  assert.equal(victory.match.breakout.killed, 20);
});
test('ground crews count but airborne pilots do not; stale point ownership never starts phase-two recapture defeat', () => {
  const f = fixture(3);
  f.match = createEncirclement();
  f.formations.push({ id: 'armor', team: 'enemy', type: 'tank', members: [{ id: 'crew', health: 100, vehicleId: 'tank' }] },
    { id: 'air', team: 'enemy', type: 'plane', members: [{ id: 'pilot', health: 100, vehicleId: 'plane' }] });
  advanceEncirclement(f.match, f.points, f.formations);
  assert.equal(f.match.breakout.strength, 4);
  for (const point of f.points) point.owner = 'enemy';
  assert.equal(advanceEncirclement(f.match, f.points, f.formations, 29), null);
  assert.equal(f.match.enemyControlSeconds, 0);
  assert.equal(f.match.breakout.stage, 'breakout');
  assert.ok(EAST_BREAKOUT.regroupSeconds > 0);
});

test('cleanup settles after 30 simulated seconds with at most ten unchanged ground enemies', () => {
  const f = fixture(30);
  for (const actor of f.members.slice(0, 20)) actor.health = 0;
  assert.equal(advanceEncirclement(f.match, f.points, f.formations, 0), null);
  assert.equal(f.match.breakout.objectiveStatus, 'achieved');
  assert.equal(advanceEncirclement(f.match, f.points, f.formations, 29.99), null);
  assert.equal(advanceEncirclement(f.match, f.points, f.formations, 0), null);
  f.members[20].health = 0;
  assert.equal(advanceEncirclement(f.match, f.points, f.formations, .01), null);
  assert.equal(f.match.breakout.cleanupIdleSeconds, 0);
  assert.equal(advanceEncirclement(f.match, f.points, f.formations, 29.99), null);
  assert.equal(advanceEncirclement(f.match, f.points, f.formations, .01), 'friendly');
  assert.equal(f.match.breakout.remaining, 9);
  assert.equal(f.match.breakout.killed, 21);
  assert.equal(f.members[21].health, 100, 'settlement must not kill the surviving soldiers');
});

test('cleanup waits above ten and during restoration, awards pending objectives and preserves failure', () => {
  const above = fixture(11);
  assert.equal(advanceEncirclement(above.match, above.points, above.formations, 100), null);
  assert.equal(above.match.breakout.cleanupIdleSeconds, 0);
  above.members[0].health = 0;
  assert.equal(advanceEncirclement(above.match, above.points, above.formations, 100), null);
  assert.equal(above.match.breakout.objectiveStatus, 'pending');
  assert.equal(advanceEncirclement(above.match, above.points, above.formations, 29.99), null);
  assert.equal(advanceEncirclement(above.match, above.points, above.formations, .01), 'friendly');
  assert.equal(above.match.breakout.killed, 1);
  assert.equal(above.match.breakout.remaining, 10);
  assert.equal(above.members[1].health, 100);
  const failed = fixture(12);
  for (const actor of failed.members.slice(0, 5)) recordEncirclementEscape(failed.match, actor.id);
  advanceEncirclement(failed.match, failed.points, failed.formations, 0);
  assert.equal(failed.match.breakout.objectiveStatus, 'failed');
  assert.equal(advanceEncirclement(failed.match, failed.points, failed.formations, 30), 'enemy');
  const forming = fixture(3);
  forming.match = createEncirclement();
  advanceEncirclement(forming.match, forming.points, forming.formations, 0, { restoreForces: true });
  assert.equal(advanceEncirclement(forming.match, forming.points, forming.formations, 100), null);
  assert.equal(forming.match.breakout.cleanupIdleSeconds, 0);
});

test('second-stage restoration cannot win on the old small denominator and retains kills made during assembly',()=>{
  const f=fixture(3);f.match=createEncirclement();
  advanceEncirclement(f.match,f.points,f.formations,0,{restoreForces:true});
  f.members[0].health=0;
  assert.equal(advanceEncirclement(f.match,f.points,f.formations,100),null);
  assert.equal(f.match.breakout.elapsed,100);
  const added=Array.from({length:67},(_,index)=>({id:`new-${index}`,health:100}));
  f.members.push(...added);
  registerBreakoutStrength(f.match,added.map(actor=>actor.id),true);
  assert.equal(f.match.breakout.strength,70);
  assert.equal(f.match.breakout.requiredKills,47);
  advanceEncirclement(f.match,f.points,f.formations,0);
  assert.equal(f.match.breakout.killed,1);
});
