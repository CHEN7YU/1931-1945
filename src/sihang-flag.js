import * as THREE from 'three';

let flagTexture;
const holes = [[.64, .62, .034], [.79, .37, .024], [.87, .76, .027], [.56, .22, .016]];

function createFlagTexture() {
  const width = 384, height = 256, pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    // DataTexture's first row is the bottom of the cloth.
    let color = [146, 47, 43];
    if (x < width / 2 && y >= height / 2) {
      color = [37, 53, 87];
      const dx = (x - width / 4) / height, dy = (y - height * .75) / height;
      const angle = Math.atan2(dy, dx), radius = Math.hypot(dx, dy);
      const sector = ((angle + Math.PI * 2) % (Math.PI / 6)) - Math.PI / 12;
      // Twelve triangular rays surrounding a separate white disc and blue ring.
      const rayRadius = .1875 * Math.cos(Math.PI / 12) /
        Math.cos(Math.PI / 12 - Math.abs(sector));
      const triangularRadius = .095 + (.1875 - .095) * (1 - Math.abs(sector) / (Math.PI / 12));
      if (radius < .0833 || radius > .104 && radius < Math.min(rayRadius, triangularRadius)) color = [212, 202, 177];
    }
    const u = x / width, v = y / height;
    const grain = .5 + .5 * Math.sin(x * 12.9898 + y * 78.233) * Math.sin(x * .37 - y * .19);
    const soot = .8 + .12 * Math.sin(u * 15 + Math.sin(v * 8)) * Math.sin(v * 11 - u * 4);
    let alpha = 255, scorch = 1;
    for (const [hx, hy, radius] of holes) {
      const dx = (u - hx) * 1.5, dy = v - hy, angle = Math.atan2(dy, dx);
      const edge = radius * (1 + .18 * Math.sin(angle * 7) + .1 * Math.sin(angle * 13 + hx * 20));
      const distance = Math.hypot(dx, dy);
      if (distance < edge) alpha = 0;
      else if (distance < edge + .009) scorch = .45;
    }
    if (u > .986 + .007 * Math.sin(y * .61) + .004 * Math.sin(y * 2.1)) alpha = 0;
    const shade = soot * (.93 + .14 * grain) * scorch, i = (y * width + x) * 4;
    pixels[i] = Math.round(color[0] * shade); pixels[i + 1] = Math.round(color[1] * shade);
    pixels[i + 2] = Math.round(color[2] * shade); pixels[i + 3] = alpha;
  }
  const texture = new THREE.DataTexture(pixels, width, height);
  texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter; texture.needsUpdate = true;
  return texture;
}

export function createSihangFlag(material, { poleHeight = 7 } = {}) {
  const group = new THREE.Group();
  group.name = 'sihang-roof-roc-flag';
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(.055, .065, poleHeight, 8), material);
  pole.position.y = poleHeight / 2; group.add(pole);
  const clothMaterial = new THREE.MeshStandardMaterial({
    map: flagTexture ??= createFlagTexture(), side: THREE.DoubleSide, roughness: .98, metalness: 0, alphaTest: .5,
  });
  const geometry = new THREE.PlaneGeometry(3, 2, 24, 16);
  geometry.translate(1.5, 0, 0);
  const rest = Float32Array.from(geometry.attributes.position.array);
  const cloth = new THREE.Mesh(geometry, clothMaterial);
  cloth.name = 'sihang-roc-cloth'; cloth.position.y = poleHeight - 1.15;
  cloth.userData.flag = { nation: 'ROC', aspect: 1.5, rays: 12, pinnedHoist: true };
  // Fixed conservative bounds cover every fold; flag is deliberately absent from solids.
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(0, -4.1, -.4), new THREE.Vector3(1.6, 1.15, .4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(.6, -1.5, 0), 2.8);
  group.add(cloth);
  function update(time, wind = .25) {
    if (!Number.isFinite(time) || !Number.isFinite(wind) || wind < 0 || wind > 1)
      throw new RangeError('Sihang flag requires finite simulation time and wind strength');
    const positions = geometry.attributes.position;
    const spread = .34 + .06 * Math.sin(time * .37) + (wind - .25) * .14, sag = Math.sqrt(1 - spread * spread);
    for (let i = 0; i < positions.count; i++) {
      const x = rest[i * 3], y = rest[i * 3 + 1], free = x / 3;
      positions.setXYZ(i, x * spread,
        x === 0 ? y : y - x * sag + free * (.025 + wind * .018) * Math.sin(x * 3.2 - time * (.65 + wind * .6) + y * 2),
        x === 0 ? 0 : free * ((.12 + wind * .16) * Math.sin(x * 2.8 - time * (.55 + wind * .6) + y * 1.3) +
          .06 * Math.sin(x * 6.5 + y * 3 - time * (.9 + wind * .7))));
    }
    positions.needsUpdate = true; geometry.computeVertexNormals();
  }
  cloth.userData.updateFlag = update; group.userData.updateFlag = update;
  update(0);
  return { group, cloth, update, triangles: 768, vertices: 425 };
}
