// TaxMachine — hand-refined procedural Three.js model (img2threejs, post-blockout).
// Rebuilds the "ROYAL TELESCRIBE" fax-typewriter from a single 3/4 reference image.
// Structure/materials/lighting authored from object-sculpt-spec.json.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  createFeedSheetTexture,
  createLcdTexture,
  createOutputSheetTexture,
  createSpaceBarTexture,
  type FeedSheetHandle,
  type LcdTextureHandle,
  type OutputSheetHandle,
  type SpaceBarHandle,
} from "./machineTextures";

export { createTaxMachineLookDevLights } from "./createTaxMachineModel.generated";
export type { ProceduralModelOptions, ProceduralModelRuntime } from "./createTaxMachineModel.generated";

type Opts = { castShadow?: boolean; receiveShadow?: boolean };

// ---------------------------------------------------------------- controls

/** World-space z of the output slot's front face — the clip line the sheet slides through. */
const SLOT_CLIP_Z = 4.45;
/** Output sheet rest position (fully ejected) and its travel distance. */
const SHEET_REST_Z = 6.7;
const SHEET_TRAVEL = 5.0;

/**
 * Runtime control surfaces for the experience page. Attached to
 * `root.userData.machineControls` by `createTaxMachineModel`.
 * NOTE: the paper-out clipping requires `renderer.localClippingEnabled = true`.
 */
export interface TaxMachineControls {
  lcd: LcdTextureHandle;
  paperIn: FeedSheetHandle;
  paperOut: OutputSheetHandle & {
    mesh: THREE.Mesh;
    /** 0 = fully inside the machine, 1 = fully ejected (rest pose). */
    setProgress(t: number): void;
  };
  spaceBar: SpaceBarHandle & { mesh: THREE.Mesh };
  /** Depress a random keycap instance; returns a restore function. */
  pressRandomKey(): () => void;
  platen: THREE.Object3D;
  nodes: Record<string, THREE.Object3D>;
}

export function getTaxMachineControls(root: THREE.Group): TaxMachineControls {
  const controls = root.userData.machineControls as TaxMachineControls | undefined;
  if (!controls) throw new Error("machineControls missing — not a TaxMachine root");
  return controls;
}

// ---------------------------------------------------------------- materials
function makeMaterials() {
  const cream = new THREE.MeshPhysicalMaterial({
    color: "#e7e1d2", roughness: 0.52, metalness: 0.0,
    clearcoat: 0.18, clearcoatRoughness: 0.5, envMapIntensity: 0.7,
  });
  const creamKey = new THREE.MeshPhysicalMaterial({
    color: "#efe9dc", roughness: 0.45, metalness: 0.0, clearcoat: 0.25,
    clearcoatRoughness: 0.4, envMapIntensity: 0.8,
  });
  const chrome = new THREE.MeshStandardMaterial({
    color: "#ccd0d6", roughness: 0.18, metalness: 1.0, envMapIntensity: 1.15,
  });
  const rubber = new THREE.MeshStandardMaterial({
    color: "#262420", roughness: 0.82, metalness: 0.0, envMapIntensity: 0.35,
  });
  const darkRecess = new THREE.MeshStandardMaterial({
    color: "#1c1a17", roughness: 0.9, metalness: 0.0, envMapIntensity: 0.25,
  });
  // Feed sheet (top, static print) and output sheet (bottom, live waveform)
  // get independent materials so the output can update + clip separately.
  const outputSheet = createOutputSheetTexture();
  const feedSheet = createFeedSheetTexture();
  const paperIn = new THREE.MeshStandardMaterial({
    color: "#f3f0e8", roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide,
    map: feedSheet.texture,
  });
  const paperOut = new THREE.MeshStandardMaterial({
    color: "#f3f0e8", roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide,
    map: outputSheet.texture,
    // Hide whatever is still "inside" the machine (behind the slot face).
    // Requires renderer.localClippingEnabled = true on the page.
    clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 0, 1), -SLOT_CLIP_Z)],
  });
  // One shared LCD texture instance for both map and emissiveMap so updates
  // stay in sync (previously two divergent canvases were created).
  const lcdHandle = createLcdTexture();
  // Matte + strongly backlit so the segmented text reads without a specular
  // hotspot from the key light / environment washing it out.
  const lcd = new THREE.MeshStandardMaterial({
    color: "#8fa085", roughness: 0.95, metalness: 0.0, envMapIntensity: 0.08,
    emissive: "#ffffff", emissiveIntensity: 1.15,
    emissiveMap: lcdHandle.texture, map: lcdHandle.texture,
  });
  const ribbonRed = new THREE.MeshStandardMaterial({ color: "#8c2b2b", roughness: 0.95 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: "#20221f", roughness: 0.12, metalness: 0, transmission: 0.0,
    clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.0, opacity: 0.9, transparent: true,
  });
  return {
    cream, creamKey, chrome, rubber, darkRecess, paperIn, paperOut, lcd,
    ribbonRed, glass, outputSheet, feedSheet, lcdHandle,
  };
}

// ---------------------------------------------------------------- helpers
function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, opts: Opts): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = opts.castShadow ?? true;
  m.receiveShadow = opts.receiveShadow ?? true;
  return m;
}
function rbox(w: number, h: number, d: number, r = 0.12): RoundedBoxGeometry {
  return new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2, h / 2, d / 2));
}

// ---------------------------------------------------------------- model
export function createTaxMachineModel(options: Opts = {}): THREE.Group {
  const o = { castShadow: options.castShadow ?? true, receiveShadow: options.receiveShadow ?? true };
  const M = makeMaterials();
  const root = new THREE.Group();
  root.name = "TaxMachine";
  const nodes: Record<string, THREE.Object3D> = { root };
  const add = (id: string, obj: THREE.Object3D, parent: THREE.Object3D = root) => {
    parent.add(obj); nodes[id] = obj; return obj;
  };

  // ---- body chassis ----
  const body = mesh(rbox(13, 2.8, 8.8, 0.55), M.cream, o);
  body.position.set(0, 1.55, 0);
  add("body", body);

  // chrome base trim
  const trim = mesh(rbox(13.3, 0.5, 9.1, 0.22), M.chrome, o);
  trim.position.set(0, 0.45, 0);
  add("chrome-base-trim", trim);

  // ball feet
  [[-5.7, 3.8], [5.7, 3.8], [-5.7, -3.8], [5.7, -3.8]].forEach(([x, z], i) => {
    const f = mesh(new THREE.SphereGeometry(0.55, 24, 18), M.chrome, o);
    f.scale.set(1, 0.7, 1); f.position.set(x, 0.16, z);
    add(`foot-${i}`, f);
  });

  // ---- carriage riser (back deck) ----
  const backDeck = mesh(rbox(12.4, 1.7, 2.9, 0.35), M.cream, o);
  backDeck.position.set(0, 3.35, -2.95);
  add("back-deck", backDeck);

  // carriage group (platen + knobs + bail + lever)
  const carriage = add("carriage", new THREE.Group());
  carriage.position.set(0, 4.45, -3.25);

  const platen = mesh(new THREE.CylinderGeometry(0.72, 0.72, 12.0, 40, 1), M.rubber, o);
  platen.rotation.z = Math.PI / 2;
  add("platen", platen, carriage);

  [-6.35, 6.35].forEach((x, i) => {
    const knob = mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.95, 36, 1), M.cream, o);
    knob.rotation.z = Math.PI / 2; knob.position.set(x, 0, 0);
    add(`knob-${i}`, knob, carriage);
    // concentric grip grooves on the outer disc face
    const outer = x + (i === 0 ? -0.48 : 0.48);
    [0.78, 0.58, 0.38].forEach((rad, g) => {
      const groove = mesh(new THREE.TorusGeometry(rad, 0.035, 8, 40), M.cream, o);
      groove.rotation.y = Math.PI / 2; groove.position.set(outer, 0, 0);
      add(`knob-groove-${i}-${g}`, groove, carriage);
    });
  });

  // paper bail rod (chrome), sits in front of platen
  const bail = mesh(new THREE.CylinderGeometry(0.11, 0.11, 11.2, 20), M.chrome, o);
  bail.rotation.z = Math.PI / 2; bail.position.set(0, 0.35, 0.85);
  add("paper-bail", bail, carriage);
  [-3.4, 0, 3.4].forEach((x, i) => {
    const roller = mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 16), M.rubber, o);
    roller.rotation.z = Math.PI / 2; roller.position.set(x, 0.35, 0.85);
    add(`bail-roller-${i}`, roller, carriage);
  });

  // type-bar basket + ribbon (center opening, in front of platen, lower)
  const basket = mesh(rbox(4.4, 1.0, 1.6, 0.15), M.darkRecess, o);
  basket.position.set(0, 3.95, -2.15);
  add("type-basket", basket);
  const ribbon = mesh(rbox(3.6, 0.14, 0.34, 0.05), M.ribbonRed, o);
  ribbon.position.set(0, 4.15, -2.05);
  add("ribbon", ribbon);

  // ---- front control panel (angled strip between carriage & keyboard) ----
  const panel = add("control-panel", new THREE.Group());
  panel.position.set(0, 3.55, -1.0);
  panel.rotation.x = -0.32;
  const panelPlate = mesh(rbox(11.6, 1.5, 0.5, 0.18), M.cream, o);
  add("control-panel-plate", panelPlate, panel);

  // LCD
  const lcd = mesh(rbox(3.9, 0.95, 0.16, 0.06), M.lcd, o);
  lcd.position.set(0, 0.05, 0.32);
  (lcd.material as THREE.Material).side = THREE.FrontSide;
  add("lcd-screen", lcd, panel);
  // LCD bezel
  const bezel = mesh(rbox(4.2, 1.2, 0.18, 0.08), M.darkRecess, o);
  bezel.position.set(0, 0.05, 0.26);
  add("lcd-bezel", bezel, panel);
  panel.remove(bezel); panel.add(bezel); panel.add(lcd); // ensure lcd draws over bezel

  // panel buttons: left FAX triplet, right MODE triplet (instanced-ish, square keys)
  const btnGeo = rbox(0.62, 0.5, 0.28, 0.08);
  const mkBtn = (x: number, id: string) => {
    const b = mesh(btnGeo.clone(), M.creamKey, o);
    b.position.set(x, 0.08, 0.34);
    add(id, b, panel);
  };
  [-4.6, -3.85, -3.1].forEach((x, i) => mkBtn(x, `fax-btn-${i}`));
  [3.1, 3.85, 4.6].forEach((x, i) => mkBtn(x, `mode-btn-${i}`));

  // ---- keyboard assembly (sloped) ----
  const kb = add("keyboard", new THREE.Group());
  kb.position.set(0, 3.02, 1.7);
  kb.rotation.x = -0.12;
  // recessed dark key well
  const well = mesh(rbox(10.2, 0.5, 4.7, 0.2), M.darkRecess, o);
  well.position.set(0, 0.1, 0);
  add("key-well", well, kb);

  // instanced round keycaps: 4 staggered rows
  const rows = [
    { n: 12, z: -1.55, off: 0.0 },  // number row
    { n: 11, z: -0.55, off: 0.45 }, // QWERTY
    { n: 10, z: 0.45, off: 0.9 },   // ASDF
    { n: 9, z: 1.45, off: 1.35 },   // ZXCV
  ];
  const total = rows.reduce((s, r) => s + r.n, 0);
  const keyGeo = new THREE.CylinderGeometry(0.42, 0.46, 0.42, 24, 1, false);
  const keys = new THREE.InstancedMesh(keyGeo, M.creamKey, total);
  keys.castShadow = true; keys.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let idx = 0;
  const spacing = 0.86;
  const keyBasePositions: { x: number; y: number; z: number }[] = [];
  rows.forEach((r) => {
    const startX = -((r.n - 1) * spacing) / 2 + (r.off - 0.6) * 0.0;
    for (let i = 0; i < r.n; i++) {
      keyBasePositions.push({ x: startX + i * spacing, y: 0.42, z: r.z });
      dummy.position.set(startX + i * spacing, 0.42, r.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      keys.setMatrixAt(idx, dummy.matrix);
      const shade = 0.92 + ((i * 7 + r.z * 13) % 5) / 40; // subtle per-key variation
      color.setStyle("#efe9dc").multiplyScalar(shade);
      keys.setColorAt(idx, color);
      idx++;
    }
  });
  keys.instanceMatrix.needsUpdate = true;
  if (keys.instanceColor) keys.instanceColor.needsUpdate = true;
  add("keycap-field", keys, kb);

  // wide space bar (front) + label overlay ("START")
  const space = mesh(rbox(5.2, 0.36, 0.85, 0.12), M.creamKey, o);
  space.position.set(0, 0.42, 2.15);
  add("space-bar", space, kb);
  const spaceBarHandle = createSpaceBarTexture();
  const spaceLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(5.0, 0.78),
    new THREE.MeshBasicMaterial({
      map: spaceBarHandle.texture, transparent: true, depthWrite: false,
    }),
  );
  spaceLabel.rotation.x = -Math.PI / 2;
  spaceLabel.position.set(0, 0.64, 2.15); // just above the space bar's top face
  add("space-bar-label", spaceLabel, kb);

  // ---- paper sheets ----
  const paperIn = mesh(makeCurvedSheet(7.2, 5.6, 0.5), M.paperIn, o);
  paperIn.position.set(0, 5.0, -3.4);
  paperIn.rotation.set(-0.62, 0, 0);
  add("paper-in", paperIn);

  // ---- received-fax output: slot at front-bottom center + sheet draping out ----
  const outSlot = mesh(rbox(5.2, 0.4, 0.25, 0.08), M.darkRecess, o);
  outSlot.position.set(0, 0.7, 4.45);
  add("output-slot", outSlot);

  // lies flat in front of the machine, emerging from the slot toward the viewer
  const paperOut = mesh(makeCurvedSheet(4.6, 5.0, 0.55), M.paperOut, o);
  paperOut.position.set(0, 0.12, SHEET_REST_Z);
  paperOut.rotation.set(-Math.PI / 2, 0, 0);
  add("paper-out", paperOut);

  // ---- ROYAL logo plate (top-right of body, near carriage) ----
  const logo = mesh(rbox(2.4, 0.06, 1.0, 0.03), M.chrome, o);
  logo.position.set(4.4, 3.0, -3.0);
  add("royal-logo-plate", logo);

  // ---- runtime control surfaces ----
  const controls: TaxMachineControls = {
    lcd: M.lcdHandle,
    paperIn: M.feedSheet,
    paperOut: {
      ...M.outputSheet,
      mesh: paperOut,
      setProgress(t: number) {
        const clamped = Math.max(0, Math.min(1, t));
        paperOut.position.z = SHEET_REST_Z - SHEET_TRAVEL * (1 - clamped);
      },
    },
    spaceBar: { ...spaceBarHandle, mesh: space },
    pressRandomKey() {
      const i = Math.floor(Math.random() * total);
      const base = keyBasePositions[i];
      const press = (y: number) => {
        dummy.position.set(base.x, y, base.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        keys.setMatrixAt(i, dummy.matrix);
        keys.instanceMatrix.needsUpdate = true;
      };
      press(base.y - 0.14);
      return () => press(base.y);
    },
    platen: nodes["platen"],
    nodes,
  };
  root.userData.machineControls = controls;

  root.userData.sculptRuntime = { nodes, meshes: {}, sockets: {}, colliders: {}, destructionGroups: {} };
  return root;
}

// gently curved sheet: PlaneGeometry with a parabolic bend along its length (z)
function makeCurvedSheet(w: number, h: number, curl: number): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(w, h, 1, 24);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = (y + h / 2) / h; // 0..1 along length
    pos.setZ(i, curl * t * t);
  }
  geo.computeVertexNormals();
  return geo;
}
