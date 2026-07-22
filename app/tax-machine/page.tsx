"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  createTaxMachineModel,
  createTaxMachineLookDevLights,
} from "@/lib/taxmachine/createTaxMachineModel";

// Named review viewpoints from the sculpt spec (qualityTargets.reviewViewpoints).
const VIEWS: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
  "hero-three-quarter": { pos: [-15.5, 11.5, 19], target: [0, 3.2, -0.5] },
  "front-orthographic": { pos: [0, 5.5, 24], target: [0, 3.2, 0] },
  "top-down": { pos: [0.01, 26, 4], target: [0, 2.5, -1] },
  "left-profile": { pos: [-26, 6, 3], target: [0, 3.2, -1] },
};

export default function TaxMachinePage() {
  const mountRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<string>("hero-three-quarter");
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const width = mount.clientWidth;
    const height = mount.clientHeight;

    // ---- renderer: ACES filmic tone mapping, soft shadows (spec lighting pass) ----
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);

    // ---- scene: warm seamless studio sweep ----
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#edeae3");

    // studio environment for chrome / cream reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 500);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 3.2, -0.5);
    controlsRef.current = controls;

    const applyView = (name: string) => {
      const v = VIEWS[name] ?? VIEWS["hero-three-quarter"];
      camera.position.set(...v.pos);
      controls.target.set(...v.target);
      controls.update();
    };
    applyView("hero-three-quarter");

    // ---- lights (studio key/fill/rim from spec) ----
    scene.add(createTaxMachineLookDevLights("reference"));

    // ---- the procedural TaxMachine model ----
    const model = createTaxMachineModel({ castShadow: true, receiveShadow: true });
    scene.add(model);

    let raf = 0;
    const renderLoop = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(renderLoop);
    };
    renderLoop();

    const onResize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    // expose for the review view switcher
    (mount as unknown as { __applyView?: (n: string) => void }).__applyView = applyView;

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      controls.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    const mount = mountRef.current as unknown as { __applyView?: (n: string) => void } | null;
    mount?.__applyView?.(view);
  }, [view]);

  return (
    <main style={{ minHeight: "100vh", background: "#edeae3", color: "#2a2a2a" }}>
      <div style={{ padding: "16px 20px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <strong style={{ fontFamily: "monospace", letterSpacing: 1 }}>ROYAL · TELESCRIBE</strong>
        <span style={{ opacity: 0.6, fontSize: 13 }}>procedural three.js rebuild · img2threejs</span>
        <span style={{ flex: 1 }} />
        {Object.keys(VIEWS).map((name) => (
          <button
            key={name}
            onClick={() => setView(name)}
            style={{
              padding: "6px 12px",
              borderRadius: 999,
              border: "1px solid #00000022",
              background: view === name ? "#2a2a2a" : "#ffffffaa",
              color: view === name ? "#fff" : "#2a2a2a",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div ref={mountRef} style={{ width: "100%", height: "calc(100vh - 64px)" }} />
    </main>
  );
}
