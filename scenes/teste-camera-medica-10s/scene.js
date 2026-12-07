// Maquete 3D (blockout) — Consultório moderno em São Paulo + médica.
// Contrato do Camera Studio:
//   export const sceneInfo  -> título, alvos de olhar, toggles, limites do mini-mapa
//   export const defaultPlan -> plano de câmera inicial (usado se não existir camera-plan.json)
//   export function createScene(THREE, { RoundedBoxGeometry, renderer }) -> { scene, update(t, actions) }
// Este arquivo não importa o three.js: recebe THREE de quem chama (Studio ou player do HyperFrames).
// Determinístico: nada de Math.random, Date.now ou fetch.

export const sceneInfo = {
  title: "Consultório SP · médica",
  character: "Médica",
  focusTargets: {
    doctor: { label: "Médica (rosto)", pos: [-0.02, 1.28, -0.48] },
    desk: { label: "Mesa + Médica", pos: [0.0, 1.05, -0.2] }
  },
  lookTargets: {
    laptop: { label: "Laptop", en: "her laptop screen", pos: [0.22, 0.86, -0.04] },
    phone: { label: "Celular", en: "the smartphone on the desk", pos: [-0.28, 0.77, 0.14] },
    window: { label: "Janela", en: "the window behind her", pos: [-0.6, 1.6, -2.0] },
    patient: { label: "Paciente (cadeira)", en: "the patient chair in front of the desk", pos: [0.58, 1.05, 1.02] }
  },
  toggles: [{ id: "phoneAlert", label: "Notificação no celular" }],
  bounds: { minX: -3.5, maxX: 3.5, minZ: -2.4, maxZ: 3.8, maxY: 3.05 },
  negativeHint: "no striped head, no white cartoon eyes, no magenta blocks, no flat grey geometry",
  legend: [
    "Cabeça listrada com 2 olhos brancos = rosto da médica (os olhos mostram para onde ela olha)",
    "Volume escuro na cabeça = cabelo cacheado",
    "Corpo branco + faixa azul = jaleco off-white sobre camisa azul-clara",
    "Bloco magenta = smartphone preto",
    "Bloco grafite com tela azul = laptop space-grey",
    "Blocos fora do janelão = prédios de São Paulo e árvores"
  ]
};

export const defaultPlan = {
  version: 1,
  fps: 30,
  width: 1920,
  height: 1080,
  shots: [
    {
      id: "s01",
      name: "Plano aberto",
      duration: 2.5,
      exportSeconds: "auto",
      notes: "Médica trabalhando calma no laptop. Consultório inteiro, cadeiras de paciente no primeiro plano.",
      keys: [
        { t: 0, pos: [-0.22, 1.52, 3.15], tgt: [0.02, 1.16, -0.35], mm: 24, curve: "stop" },
        { t: 2.5, pos: [-0.08, 1.4, 2.3], tgt: [0.0, 1.18, -0.45], mm: 24, curve: "stop" }
      ]
    },
    {
      id: "s02",
      name: "Orbital hero",
      duration: 3.0,
      exportSeconds: "auto",
      notes: "Ela segue digitando; no fim o celular acende e ela começa a virar o rosto pra ele.",
      keys: [
        { t: 0, pos: [1.225, 1.2, 0.613], tgt: [0.02, 1.2, -0.38], mm: 35, curve: "stop" },
        { t: 1, pos: [0.439, 1.213, 1.141], tgt: [0.0, 1.193, -0.36], mm: 35, curve: "pass" },
        { t: 2, pos: [-0.502, 1.227, 1.124], tgt: [-0.02, 1.187, -0.34], mm: 35, curve: "pass" },
        { t: 3, pos: [-1.25, 1.24, 0.567], tgt: [-0.04, 1.18, -0.32], mm: 35, curve: "stop" }
      ]
    },
    {
      id: "s03",
      name: "Rosto e celular",
      duration: 2.5,
      exportSeconds: "auto",
      notes: "Ela olha o celular, lê com calma e volta o olhar com um leve sorriso confiante.",
      keys: [
        { t: 0, pos: [-0.22, 1.3, 0.32], tgt: [-0.02, 1.27, -0.48], mm: 50, curve: "stop" },
        { t: 0.35, pos: [-0.24, 1.3, 0.33], tgt: [-0.02, 1.27, -0.48], mm: 50, curve: "stop" },
        { t: 0.7, pos: [-0.45, 1.2025, 0.415], tgt: [-0.165, 1.0075, -0.155], mm: 50, curve: "pass" },
        { t: 1.05, pos: [-0.48, 1.07, 0.41], tgt: [-0.28, 0.76, 0.14], mm: 50, curve: "stop" },
        { t: 1.55, pos: [-0.45, 1.03, 0.37], tgt: [-0.28, 0.76, 0.14], mm: 50, curve: "stop" },
        { t: 1.9, pos: [-0.4275, 1.19, 0.4075], tgt: [-0.165, 1.01, -0.155], mm: 50, curve: "pass" },
        { t: 2.2, pos: [-0.18, 1.29, 0.34], tgt: [-0.02, 1.28, -0.48], mm: 50, curve: "stop" },
        { t: 2.5, pos: [-0.16, 1.29, 0.35], tgt: [-0.02, 1.28, -0.48], mm: 50, curve: "stop" }
      ]
    },
    {
      id: "s04",
      name: "Plano geral",
      duration: 2.0,
      exportSeconds: "auto",
      notes: "Ela volta ao laptop, tranquila e confiante. A câmera recua revelando o consultório.",
      keys: [
        { t: 0, pos: [0.06, 1.42, 2.35], tgt: [0.0, 1.18, -0.42], mm: 24, curve: "stop" },
        { t: 2, pos: [0.24, 1.58, 3.35], tgt: [-0.04, 1.14, -0.35], mm: 24, curve: "stop" }
      ]
    }
  ],
  actions: {
    look: [
      { t: 0, target: "laptop", dur: 0 },
      { t: 4.7, target: "phone", dur: 0.8 },
      { t: 7.05, target: "camera", dur: 0.65 },
      { t: 8.0, target: "laptop", dur: 0.5 }
    ],
    toggles: {
      phoneAlert: [
        { t: 4.65, on: true },
        { t: 7.8, on: false }
      ]
    }
  }
};

export function createScene(THREE, opts = {}) {
  const { RoundedBoxGeometry, renderer } = opts;

  if (renderer) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbe4ef);
  scene.fog = new THREE.Fog(0xdbe4ef, 12, 34);

  // ---------- Luz ----------
  scene.add(new THREE.HemisphereLight(0xf8fbff, 0x8d877f, 1.35));
  const backWindowLight = new THREE.DirectionalLight(0xfffaf0, 1.85);
  backWindowLight.position.set(-2.2, 3.6, -4.5);
  backWindowLight.castShadow = true;
  backWindowLight.shadow.mapSize.set(2048, 2048);
  backWindowLight.shadow.camera.near = 0.5;
  backWindowLight.shadow.camera.far = 16;
  backWindowLight.shadow.camera.left = -5.5;
  backWindowLight.shadow.camera.right = 5.5;
  backWindowLight.shadow.camera.top = 4.5;
  backWindowLight.shadow.camera.bottom = -3.5;
  backWindowLight.shadow.bias = -0.0005;
  scene.add(backWindowLight);
  const frontBounce = new THREE.DirectionalLight(0xfff7ee, 1.25);
  frontBounce.position.set(1.8, 2.5, 3.8);
  scene.add(frontBounce);
  const ceilingLight = new THREE.PointLight(0xfffdf8, 0.9, 10);
  ceilingLight.position.set(0, 2.9, 0.4);
  scene.add(ceilingLight);

  // ---------- Texturas procedurais ----------
  function makeStripedTexture(c1, c2) {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext("2d");
    ctx.fillStyle = c1;
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = c2;
    for (let i = -256; i < 512; i += 48) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 22, 0);
      ctx.lineTo(i + 22 - 256, 256);
      ctx.lineTo(i - 256, 256);
      ctx.closePath();
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }
  function makeFloorTexture() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#b8a691";
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = "rgba(85,70,55,0.18)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    return tex;
  }

  // ---------- Materiais ----------
  const M = (color, roughness = 0.8, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const matWallClean = M(0xe6e3dc, 0.92);
  const matCeiling = M(0xf2f1ee, 0.95);
  const matFloor = new THREE.MeshStandardMaterial({ map: makeFloorTexture(), roughness: 0.78 });
  const matWoodLight = M(0xc29e78, 0.62);
  const matWoodSlat = M(0xb08b63, 0.68);
  const matWindowFrame = M(0x454a52, 0.45, { metalness: 0.35 });
  const matBlind = M(0xeeece7, 0.9);
  const matDeskMat = M(0x22252a, 0.55);
  const matDarkGrey = M(0x353942, 0.55);
  const matOffWhite = M(0xf2f0eb, 0.75);
  const matRug = M(0xd6d2c9, 0.95);
  const matPlant = M(0x4d7a47, 0.8);
  const matTreeOut = M(0x6f966a, 0.9);
  const matDoctorStripe = new THREE.MeshStandardMaterial({ map: makeStripedTexture("#d93232", "#1e1e24"), roughness: 0.55 });
  const matHair = M(0x1c1715, 0.85);
  const matLabCoat = M(0xf7f8fa, 0.68);
  const matShirtBlue = M(0x6592c6, 0.7);
  const matEye = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const matPupil = new THREE.MeshBasicMaterial({ color: 0x111318 });
  const matLaptopBody = M(0x555b66, 0.35, { metalness: 0.4 });
  const matLaptopScreen = M(0x48a8d8, 0.25, { emissive: 0x1c648a, emissiveIntensity: 0.55 });
  const matPhoneBody = M(0xe6007a, 0.32);
  const matPhoneScreen = M(0xff85c8, 0.2, { emissive: 0xff2a9d, emissiveIntensity: 0.35 });

  function addBox(parent, w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0, radius = 0.015) {
    const geo = radius > 0 && RoundedBoxGeometry ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  // ---------- Skyline de SP fora do janelão ----------
  const skyline = new THREE.Group();
  scene.add(skyline);
  for (const [tx, ty, tz, tr] of [
    [-5.5, 0.3, -6.2, 1.5], [-3.2, 0.2, -5.8, 1.3], [-1.0, 0.4, -6.4, 1.4],
    [1.4, 0.3, -6.0, 1.5], [3.8, 0.2, -5.9, 1.35], [6.0, 0.4, -6.5, 1.6]
  ]) {
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(tr, 1), matTreeOut);
    crown.position.set(tx, ty, tz);
    skyline.add(crown);
  }
  for (const [bx, by, bz, bw, bh, bd, col] of [
    [-9.5, 6.0, -14.5, 2.4, 11.0, 2.2, 0xd8d3c9], [-6.2, 5.2, -12.5, 2.0, 9.5, 2.0, 0xcac6be],
    [-3.8, 7.0, -16.5, 2.6, 13.0, 2.4, 0xd2d6dc], [-1.2, 4.8, -13.0, 1.9, 8.8, 2.0, 0xe0dad0],
    [1.3, 6.5, -15.5, 2.3, 12.2, 2.2, 0xcfd3d9], [3.9, 5.5, -12.8, 2.1, 10.0, 2.0, 0xdcd6cb],
    [6.6, 7.2, -16.0, 2.5, 13.5, 2.3, 0xc9cdd4], [9.4, 5.0, -13.5, 2.2, 9.2, 2.1, 0xd7d1c7],
    [-4.8, 4.2, -21.0, 3.0, 15.0, 2.6, 0xc3c9d1], [2.5, 5.0, -22.0, 3.2, 16.5, 2.6, 0xc8ced6]
  ]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), M(col, 0.92));
    b.position.set(bx, by - 2.0, bz);
    skyline.add(b);
  }

  // ---------- Consultório ----------
  const room = new THREE.Group();
  scene.add(room);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 6.6), matFloor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, 0.8);
  floor.receiveShadow = true;
  room.add(floor);
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 6.6), matCeiling);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, 3.1, 0.8);
  ceiling.userData.hideInMap = true;
  room.add(ceiling);

  // Parede do fundo com janelão panorâmico
  addBox(room, 6.8, 0.9, 0.16, matWallClean, 0, 0.45, -2.04, 0, 0, 0, 0);
  addBox(room, 6.8, 0.36, 0.16, matWallClean, 0, 2.92, -2.04, 0, 0, 0, 0);
  addBox(room, 1.0, 1.9, 0.16, matWallClean, -2.9, 1.85, -2.04, 0, 0, 0, 0);
  addBox(room, 1.0, 1.9, 0.16, matWallClean, 2.9, 1.85, -2.04, 0, 0, 0, 0);
  addBox(room, 4.86, 0.07, 0.08, matWindowFrame, 0, 0.92, -2.0, 0, 0, 0, 0.005);
  addBox(room, 4.86, 0.07, 0.08, matWindowFrame, 0, 2.74, -2.0, 0, 0, 0, 0.005);
  addBox(room, 0.07, 1.86, 0.08, matWindowFrame, -2.4, 1.83, -2.0, 0, 0, 0, 0.005);
  addBox(room, 0.07, 1.86, 0.08, matWindowFrame, 2.4, 1.83, -2.0, 0, 0, 0, 0.005);
  addBox(room, 0.06, 1.84, 0.07, matWindowFrame, 0.05, 1.83, -2.0, 0, 0, 0, 0.004);
  addBox(room, 4.72, 0.16, 0.03, matBlind, 0, 2.66, -1.94, 0, 0, 0, 0.004);
  // Paredes laterais
  addBox(room, 0.14, 3.1, 6.6, matWallClean, -3.35, 1.55, 0.8, 0, 0, 0, 0);
  addBox(room, 0.14, 3.1, 6.6, matWallClean, 3.35, 1.55, 0.8, 0, 0, 0, 0);
  // Painel ripado + aparador (esquerda)
  const slats = new THREE.Group();
  slats.position.set(-3.26, 1.55, -0.2);
  room.add(slats);
  for (let i = 0; i < 14; i++) addBox(slats, 0.035, 2.95, 0.06, matWoodSlat, 0, 0, -1.3 + i * 0.14, 0, 0, 0, 0.004);
  addBox(room, 0.42, 0.68, 1.55, matOffWhite, -3.02, 0.34, 0.35, 0, 0, 0, 0.015);
  addBox(room, 0.44, 0.035, 1.57, matWoodLight, -3.02, 0.7, 0.35, 0, 0, 0, 0.008);
  // Estante (direita) + quadro
  const rightShelf = new THREE.Group();
  rightShelf.position.set(3.06, 0, -0.35);
  room.add(rightShelf);
  addBox(rightShelf, 0.38, 2.35, 1.55, matOffWhite, 0, 1.175, 0, 0, 0, 0, 0.015);
  for (let i = 0; i < 4; i++) {
    const py = 0.55 + i * 0.44;
    addBox(rightShelf, 0.4, 0.035, 1.44, matWoodLight, -0.02, py, 0, 0, 0, 0, 0.005);
    addBox(rightShelf, 0.22, 0.24, 0.18, matDarkGrey, -0.02, py + 0.14, -0.35 + i * 0.18, 0, 0, 0, 0.008);
  }
  addBox(room, 0.03, 0.92, 0.7, matWoodLight, 3.26, 1.68, 1.15, 0, 0, 0, 0.005);
  addBox(room, 0.035, 0.82, 0.6, matOffWhite, 3.25, 1.68, 1.15, 0, 0, 0, 0.003);

  function makePlant(x, y, z, scale = 1.0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.scale.setScalar(scale);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.34, 16), matOffWhite);
    pot.position.y = 0.17;
    pot.castShadow = true;
    pot.receiveShadow = true;
    g.add(pot);
    for (const [lx, ly, lz, lw, lh, rx, rz] of [
      [0, 0.65, 0, 0.06, 0.65, 0.0, 0.1], [-0.14, 0.72, 0.06, 0.055, 0.72, 0.22, 0.32],
      [0.14, 0.7, -0.05, 0.055, 0.68, -0.2, -0.3], [-0.08, 0.76, -0.1, 0.05, 0.78, -0.25, 0.18],
      [0.1, 0.74, 0.1, 0.05, 0.72, 0.25, -0.2]
    ]) {
      const blade = new THREE.Mesh(new THREE.ConeGeometry(lw * 2.2, lh, 6), matPlant);
      blade.position.set(lx, ly, lz);
      blade.rotation.set(rx, 0, rz);
      blade.castShadow = true;
      g.add(blade);
    }
    room.add(g);
    return g;
  }
  makePlant(-1.95, 0, -1.45, 1.25);
  makePlant(2.15, 0, -1.45, 0.95);
  addBox(room, 3.6, 0.012, 2.8, matRug, 0, 0.006, 0.15, 0, 0, 0, 0.005);

  // ---------- Mesa, props e cadeiras ----------
  const desk = new THREE.Group();
  scene.add(desk);
  addBox(desk, 1.76, 0.045, 0.84, matWoodLight, 0, 0.7275, 0, 0, 0, 0, 0.012);
  for (const [lx, lz] of [[-0.8, -0.34], [0.8, -0.34], [-0.8, 0.34], [0.8, 0.34]]) {
    addBox(desk, 0.055, 0.71, 0.055, matDarkGrey, lx, 0.355, lz, 0, 0, 0, 0.008);
  }
  addBox(desk, 0.86, 0.006, 0.44, matDeskMat, 0.08, 0.753, -0.04, 0, 0, 0, 0.002);

  const laptop = new THREE.Group();
  laptop.position.set(0.24, 0.756, -0.02);
  laptop.rotation.y = -0.36;
  desk.add(laptop);
  addBox(laptop, 0.34, 0.014, 0.23, matLaptopBody, 0, 0.007, 0, 0, 0, 0, 0.004);
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, 0.014, 0.11);
  lidPivot.rotation.x = 0.28;
  laptop.add(lidPivot);
  addBox(lidPivot, 0.34, 0.22, 0.012, matLaptopBody, 0, 0.11, 0, 0, 0, 0, 0.004);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.19), matLaptopScreen);
  scr.position.set(0, 0.11, -0.007);
  scr.rotation.y = Math.PI;
  lidPivot.add(scr);

  addBox(desk, 0.15, 0.026, 0.21, matDarkGrey, -0.66, 0.763, 0.12, 0, 0.04, 0, 0.004);
  const penCup = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.034, 0.095, 16), matDarkGrey);
  penCup.position.set(-0.46, 0.798, 0.08);
  penCup.castShadow = true;
  desk.add(penCup);
  const miniPot = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.085, 14), matRug);
  miniPot.position.set(0.72, 0.792, 0.12);
  miniPot.castShadow = true;
  desk.add(miniPot);
  const miniLeaf = new THREE.Mesh(new THREE.DodecahedronGeometry(0.085, 1), matPlant);
  miniLeaf.position.set(0.72, 0.88, 0.12);
  desk.add(miniLeaf);

  const phone = new THREE.Group();
  phone.position.set(-0.28, 0.756, 0.14);
  phone.rotation.y = 0.24;
  desk.add(phone);
  addBox(phone, 0.082, 0.014, 0.166, matPhoneBody, 0, 0.007, 0, 0, 0, 0, 0.006);
  const phoneScr = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.15), matPhoneScreen);
  phoneScr.rotation.x = -Math.PI / 2;
  phoneScr.position.set(0, 0.0146, 0);
  phone.add(phoneScr);
  const notifBarMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  const notifBar = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.024), notifBarMat);
  notifBar.rotation.x = -Math.PI / 2;
  notifBar.position.set(0, 0.0154, -0.036);
  phone.add(notifBar);

  const chair = new THREE.Group();
  chair.position.set(-0.02, 0, -0.52);
  desk.add(chair);
  addBox(chair, 0.48, 0.06, 0.46, matDarkGrey, 0, 0.46, 0, 0, 0, 0, 0.02);
  addBox(chair, 0.46, 0.5, 0.06, matDarkGrey, 0, 0.75, -0.21, -0.05, 0, 0, 0.02);
  const chairPole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 12), matWindowFrame);
  chairPole.position.y = 0.23;
  chair.add(chairPole);
  const chairBase = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.035, 16), matDarkGrey);
  chairBase.position.y = 0.025;
  chair.add(chairBase);

  function makeGuestChair(x, z, ry) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    addBox(g, 0.5, 0.07, 0.48, matOffWhite, 0, 0.45, 0, 0, 0, 0, 0.025);
    addBox(g, 0.5, 0.34, 0.07, matOffWhite, 0, 0.65, 0.21, 0.08, 0, 0, 0.025);
    for (const [lx, lz] of [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]]) {
      addBox(g, 0.04, 0.44, 0.04, matWoodLight, lx, 0.22, lz, 0, 0, 0, 0.008);
    }
    desk.add(g);
  }
  makeGuestChair(-0.56, 1.02, 0.18);
  makeGuestChair(0.58, 1.02, -0.22);

  // ---------- Médica ----------
  const doctor = new THREE.Group();
  doctor.position.set(-0.02, 0, -0.5);
  scene.add(doctor);
  addBox(doctor, 0.34, 0.16, 0.3, matDarkGrey, 0, 0.56, 0.05, 0, 0, 0, 0.06);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.28, 10, 20), matLabCoat);
  torso.position.set(0, 0.88, 0);
  torso.castShadow = true;
  doctor.add(torso);
  addBox(doctor, 0.37, 0.4, 0.24, matLabCoat, 0, 0.87, -0.02, 0, 0, 0, 0.08);
  addBox(doctor, 0.15, 0.32, 0.15, matShirtBlue, 0, 0.9, 0.082, 0, 0, 0, 0.035);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.054, 0.11, 14), matDoctorStripe);
  neck.position.set(0, 1.13, 0.01);
  doctor.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.28, 0.02);
  doctor.add(headGroup);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.116, 22, 18), matDoctorStripe);
  head.scale.set(0.92, 1.08, 0.96);
  head.castShadow = true;
  headGroup.add(head);
  for (const [cx, cy, cz, cr] of [
    [0, 0.11, -0.04, 0.085], [-0.11, 0.06, -0.02, 0.075], [0.11, 0.06, -0.02, 0.075],
    [-0.125, -0.03, -0.03, 0.072], [0.125, -0.03, -0.03, 0.072], [0, 0.02, -0.12, 0.095],
    [-0.08, -0.06, -0.09, 0.072], [0.08, -0.06, -0.09, 0.072], [-0.07, 0.12, 0.02, 0.062], [0.07, 0.12, 0.02, 0.062]
  ]) {
    const curl = new THREE.Mesh(new THREE.DodecahedronGeometry(cr, 1), matHair);
    curl.position.set(cx, cy, cz);
    curl.castShadow = true;
    headGroup.add(curl);
  }
  const eyeGeo = new THREE.SphereGeometry(0.022, 12, 10);
  const pupilGeo = new THREE.SphereGeometry(0.01, 10, 8);
  for (const ex of [-0.04, 0.04]) {
    const eye = new THREE.Mesh(eyeGeo, matEye);
    eye.position.set(ex, 0.01, 0.104);
    headGroup.add(eye);
    const pupil = new THREE.Mesh(pupilGeo, matPupil);
    pupil.position.set(ex, 0.01, 0.122);
    headGroup.add(pupil);
  }

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.2, 1.01, 0.01);
  doctor.add(leftArm);
  addBox(leftArm, 0.088, 0.25, 0.088, matLabCoat, -0.01, -0.11, 0.08, -0.45, 0, 0.14, 0.035);
  const leftForearm = addBox(leftArm, 0.074, 0.074, 0.31, matLabCoat, 0.14, -0.21, 0.27, 0.05, 0.52, 0, 0.03);
  const rightArm = new THREE.Group();
  rightArm.position.set(0.2, 1.01, 0.01);
  doctor.add(rightArm);
  addBox(rightArm, 0.088, 0.25, 0.088, matLabCoat, 0.02, -0.11, 0.08, -0.45, 0, -0.12, 0.035);
  const rightForearm = addBox(rightArm, 0.074, 0.074, 0.3, matLabCoat, 0.02, -0.21, 0.27, 0.05, -0.08, 0, 0.03);

  const HEAD_WORLD = [-0.02, 1.28, -0.48];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (u) => u * u * (3 - 2 * u);

  function weightOf(look, id) {
    if (!look) return 0;
    let w = 0;
    if (look.to === id) w += look.blend;
    if (look.from === id) w += 1 - look.blend;
    return clamp(w, 0, 1);
  }

  // Estado das ações a cada frame. actions = { look: { point, from, to, blend } | null, toggles: { phoneAlert } }
  function update(t, actions = {}) {
    const look = actions.look;
    if (look && look.point) {
      const dx = look.point[0] - HEAD_WORLD[0];
      const dy = look.point[1] - HEAD_WORLD[1];
      const dz = look.point[2] - HEAD_WORLD[2];
      const yaw = Math.atan2(dx, dz);
      const pitch = Math.atan2(-dy, Math.hypot(dx, dz));
      headGroup.rotation.y = clamp(yaw, -1.05, 1.05);
      headGroup.rotation.x = clamp(pitch, -0.45, 0.6);
    } else {
      headGroup.rotation.set(0.15, 0, 0);
    }

    const typing = weightOf(look, "laptop");
    const reach = weightOf(look, "phone");
    leftForearm.position.y = -0.21 + Math.sin(t * 14.0) * 0.007 * typing;
    rightForearm.position.y = -0.21 + Math.cos(t * 15.5) * 0.007 * typing;
    leftForearm.position.x = 0.14 + (-0.02 - 0.14) * smooth(reach);

    const alert = (actions.toggles && actions.toggles.phoneAlert) || 0;
    const pulse = alert > 0.1 ? 0.5 + 0.5 * Math.sin(t * 9.0) : 0;
    matPhoneScreen.emissiveIntensity = 0.25 + alert * (0.95 + 0.45 * pulse);
    notifBarMat.opacity = 0.25 + alert * 0.75;
  }

  return { scene, update, lookTargets: sceneInfo.lookTargets, toggles: sceneInfo.toggles };
}
