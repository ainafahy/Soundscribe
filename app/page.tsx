"use client";

/**
 * The Machine — Soundscribe's main interactive experience.
 *
 * loading  → static machine + wordmark writing itself in, until the scene's first frame
 * landing  → 3/4 hero shot, machine far, wordmark layered behind
 * approach → scroll or click sweeps the camera to the front view
 * start    → "START" on the space bar; free-play orbit (rotate/zoom) enabled
 * typing   → machine blurs; letter card with fully editable fields
 * sending  → card swallowed; cached fields play instantly while the body streams;
 *            waveform sheet slides out on the audio clock
 * done     → free-play again; click the paper (or "view letter") → PNG viewer overlay
 */

import { Syne_Tactile } from "next/font/google";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  createTaxMachineModel,
  createTaxMachineLookDevLights,
  getTaxMachineControls,
  type TaxMachineControls,
} from "@/lib/taxmachine/createTaxMachineModel";
import {
  chunkAudioUniform,
  compressLongSilences,
  renderAudioRowCanvas,
  trimAudioSilence,
} from "@/lib/audioWaveform";
import {
  composeLetterCanvas,
  LETTER,
  LETTER_CONTENT_W,
  type MachineLetterRow,
} from "@/lib/letterImage";
import { canvasToPngBlob } from "@/lib/renderPng";
import { buildLetterPayload, embedLetterPayload } from "@/lib/stego";
import { embedLetterWatermark } from "@/lib/watermark";
import LetterDecoder from "@/components/LetterDecoder";
import { concatFloat32 } from "@/lib/tts/pcm";
import { ttsEngine, type SynthRequest, type SynthResult } from "@/lib/tts";
import { getCached, synthKey, synthQueue } from "@/lib/tts/fieldCache";
import { playClick } from "@/lib/ui/clickSound";
import styles from "./machine.module.css";

const syneTactile = Syne_Tactile({ weight: "400", subsets: ["latin"] });

type Phase = "landing" | "approach" | "start" | "typing" | "sending" | "done";

/** Camera poses. far = 3/4 hero; start/output front-facing. Tune via ?debug=1. */
const POSES: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
  far: { pos: [46, 16, 62], target: [0, 3.2, 0] },
  start: { pos: [0, 17.5, 22.5], target: [0, 2.6, 0.4] },
  output: { pos: [-3, 10, 32], target: [0, 1.8, 3.2] },
};

/** Voice: env override, else a per-engine female default. */
const VOICE_ID =
  ttsEngine.id === "gradium"
    ? "T9_3eOYcaBcVDFcH" // Aïna — cloned voice
    : process.env.NEXT_PUBLIC_TTS_VOICE || (ttsEngine.id === "pocket" ? "fantine" : undefined);

const DEFAULT_FIELDS = {
  address1: "Aïna Fahy",
  address2: "22 Lovely Road",
  address3: "00420 Happy City",
  dear: "My dear lover,",
  conclusion: "With Love,",
  signature: "Yours truly,",
};
type Fields = typeof DEFAULT_FIELDS;
type FieldKey = keyof Fields;
const FIELD_ORDER: FieldKey[] = [
  "address1",
  "address2",
  "address3",
  "dear",
  "conclusion",
  "signature",
];

interface RowSpec {
  key: string;
  text: string;
  cut: boolean;
}

function buildRows(fields: Fields, message: string): RowSpec[] {
  return [
    { key: "address1", text: fields.address1.trim(), cut: true },
    { key: "address2", text: fields.address2.trim(), cut: true },
    { key: "address3", text: fields.address3.trim(), cut: true },
    { key: "dear", text: fields.dear.trim(), cut: true },
    { key: "text", text: message.trim(), cut: false },
    { key: "conclusion", text: fields.conclusion.trim(), cut: true },
    { key: "signature", text: fields.signature.trim(), cut: true },
  ];
}

/** Per-row audio → paper-letter rows (align + section gaps) + playback buffer. */
function buildLetterArt(
  rows: RowSpec[],
  audioByRow: Map<string, SynthResult>,
): { letterRows: MachineLetterRow[]; playback: Float32Array; sampleRate: number } {
  const PX_PER_SECOND = 450;
  const maxPx = LETTER_CONTENT_W;
  const letterRows: MachineLetterRow[] = [];
  const speech: Float32Array[] = [];
  let sampleRate = 24000;
  let addrLastIdx = -1;
  let dearIdx = -1;
  let bodyIdx = -1;

  for (const row of rows) {
    const result = audioByRow.get(row.key);
    if (!result) continue;
    sampleRate = result.sampleRate;
    if (speech.length > 0) speech.push(new Float32Array(Math.round(0.25 * sampleRate)));
    speech.push(trimAudioSilence(result.audio));

    const audio = compressLongSilences(trimAudioSilence(result.audio), sampleRate, 60);
    const maxSamplesPerRow = Math.floor((maxPx / PX_PER_SECOND) * sampleRate);
    const chunks = row.cut
      ? [audio.length > maxSamplesPerRow ? audio.subarray(0, maxSamplesPerRow) : audio]
      : chunkAudioUniform(audio, maxSamplesPerRow, sampleRate, 15);
    const align: "left" | "right" = row.key.startsWith("address") ? "right" : "left";

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];
      const isLast = ci === chunks.length - 1;
      let widthPx: number;
      if (chunks.length > 1 && !isLast) {
        widthPx = maxPx;
      } else {
        const naturalPx = Math.round((chunk.length / sampleRate) * PX_PER_SECOND);
        widthPx = Math.max(80, Math.min(naturalPx, maxPx));
      }
      const canvas = renderAudioRowCanvas({
        audio: chunk,
        widthPx,
        heightPx: LETTER.rowH,
        fg: "#161412",
      });
      letterRows.push({ canvas, align });
    }
    const last = letterRows.length - 1;
    if (row.key.startsWith("address")) addrLastIdx = last;
    else if (row.key === "dear") dearIdx = last;
    else if (row.key === "text") bodyIdx = last;
  }

  // section spacing
  if (addrLastIdx >= 0 && letterRows[addrLastIdx]) letterRows[addrLastIdx].gapAfter = LETTER.gapAfterAddress;
  if (dearIdx >= 0 && letterRows[dearIdx]) letterRows[dearIdx].gapAfter = LETTER.gapAfterGreeting;
  if (bodyIdx >= 0 && letterRows[bodyIdx]) letterRows[bodyIdx].gapAfter = LETTER.gapAfterBody;

  return { letterRows, playback: concatFloat32(speech), sampleRate };
}

const WORDMARK = "Soundscribe";

/** Header portfolio link. TODO: confirm Aïna's real portfolio URL. */
const PORTFOLIO_URL = "https://ainafahy.com";

/**
 * Frosted-glass blur for the About overlay. Applied INLINE (not via the CSS
 * module) because this project's CSS pipeline strips `backdrop-filter` from
 * module output. The backdrop blurs the whole scene; the panel frosts on top.
 */
const ABOUT_BACKDROP_BLUR = "blur(7px) saturate(115%)";
const ABOUT_PANEL_BLUR = "blur(32px) saturate(175%)";

/**
 * Metallic "liquid-metal" action button (layered pillow shading).
 * Renders an <a> when `href` is given, otherwise a <button>. The nested
 * outer/inner/span structure is what produces the pressed-in gloss on hover.
 */
function MetalButton({
  children,
  wide = false,
  small = false,
  href,
  download,
  onClick,
  disabled,
}: {
  children: ReactNode;
  wide?: boolean;
  small?: boolean;
  href?: string;
  download?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const cls = `${styles.metalBtn} ${wide ? styles.metalBtnWide : ""} ${
    small ? styles.metalBtnSmall : ""
  }`;
  const handleClick = () => {
    playClick();
    onClick?.();
  };
  const inner = (
    <span className={styles.metalBtnOuter}>
      <span className={styles.metalBtnInner}>
        <span className={syneTactile.className}>{children}</span>
      </span>
    </span>
  );
  if (href) {
    return (
      <a className={cls} href={href} download={download} onClick={handleClick}>
        {inner}
      </a>
    );
  }
  return (
    <button className={cls} onClick={handleClick} disabled={disabled}>
      {inner}
    </button>
  );
}

export default function MachinePage() {
  const mountRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("landing");
  const phaseRef = useRef<Phase>("landing");
  const setPhaseBoth = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);

  // Fail-safe: the loader must always clear, even if the first-frame signal
  // is missed (throttled tab, WebGL hiccup) — never strand the static screen.
  useEffect(() => {
    const t = setTimeout(() => {
      readyRef.current = true;
      setReady(true);
    }, 3500);
    return () => clearTimeout(t);
  }, []);

  const [fields, setFields] = useState<Fields>(DEFAULT_FIELDS);
  const fieldsRef = useRef(fields);
  const [message, setMessage] = useState("");
  const [swallowing, setSwallowing] = useState(false);
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [decoderOpen, setDecoderOpen] = useState(false);
  const [statusLine, setStatusLine] = useState("");

  const machineRef = useRef<TaxMachineControls | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const glossRef = useRef<HTMLDivElement>(null);

  // camera rig
  const desiredPos = useRef(new THREE.Vector3(...POSES.far.pos));
  const desiredTarget = useRef(new THREE.Vector3(...POSES.far.target));
  const onArriveRef = useRef<(() => void) | null>(null);
  const arriveDeadlineRef = useRef(0);
  const camModeRef = useRef<"rig" | "free">("rig");
  const rigApiRef = useRef<{
    enterFree(): void;
    exitFree(): void;
    distanceToDesired(): number;
  } | null>(null);

  // audio
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playStartRef = useRef(0);
  const playCursorRef = useRef(0);
  const liveSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playbackRef = useRef<SynthResult | null>(null);
  const replaySourceRef = useRef<AudioBufferSourceNode | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);

  // prefetch debounce timers, per field
  const debounceRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const reqFor = useCallback(
    (text: string): SynthRequest => ({ text: text.trim(), voiceId: VOICE_ID }),
    [],
  );

  const flyTo = useCallback((pose: keyof typeof POSES, onArrive?: () => void) => {
    desiredPos.current.set(...POSES[pose].pos);
    desiredTarget.current.set(...POSES[pose].target);
    onArriveRef.current = onArrive ?? null;
    const dist = rigApiRef.current?.distanceToDesired() ?? 40;
    arriveDeadlineRef.current =
      performance.now() + THREE.MathUtils.clamp(1500 + 350 * dist, 2500, 6000);
  }, []);

  // ------------------------------------------------------------- scene
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const debug = window.location.search.includes("debug=1");

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true, // enables canvas capture (loader image, sharing)
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.9;
    renderer.localClippingEnabled = true;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = null;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(32, mount.clientWidth / mount.clientHeight, 0.1, 500);
    // The 32° vertical FOV frames the machine for landscape screens. On a
    // portrait phone that crops the machine hard (reads as "zoomed in"), so
    // below the design aspect we widen the vertical FOV to keep the same
    // horizontal field of view instead.
    const BASE_FOV = 32;
    const BASE_ASPECT = 1.6;
    const MAX_FOV_BOOST = 1.9; // full compensation makes the machine tiny; cap it
    const applyFraming = () => {
      const aspect = mount.clientWidth / Math.max(1, mount.clientHeight);
      camera.aspect = aspect;
      if (aspect < BASE_ASPECT) {
        const boost = Math.min(BASE_ASPECT / aspect, MAX_FOV_BOOST);
        const halfH = Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2)) * boost;
        camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(halfH));
      } else {
        camera.fov = BASE_FOV;
      }
      camera.updateProjectionMatrix();
    };
    applyFraming();
    camera.position.set(...POSES.far.pos);
    const camPos = camera.position.clone();
    const camTarget = new THREE.Vector3(...POSES.far.target);
    camera.lookAt(camTarget);

    // one OrbitControls for free-play (start/done phases) + debug
    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.enablePan = false;
    orbit.minDistance = 8;
    orbit.maxDistance = 42;
    orbit.minPolarAngle = 0.15 * Math.PI;
    orbit.maxPolarAngle = 0.55 * Math.PI;
    orbit.enabled = false;

    rigApiRef.current = {
      enterFree() {
        onArriveRef.current = null; // stale arrivals must not hijack free play
        orbit.target.copy(camTarget);
        orbit.enabled = true;
        orbit.update();
        camModeRef.current = "free";
      },
      exitFree() {
        orbit.enabled = false;
        camPos.copy(camera.position);
        camTarget.copy(orbit.target);
        camModeRef.current = "rig";
      },
      distanceToDesired() {
        return camera.position.distanceTo(desiredPos.current);
      },
    };
    if (debug) {
      rigApiRef.current.enterFree();
      (window as unknown as { __dbg?: object }).__dbg = { camera, orbit };
    }

    scene.add(createTaxMachineLookDevLights("reference"));
    const model = createTaxMachineModel();
    scene.add(model);
    const machine = getTaxMachineControls(model);
    machineRef.current = machine;
    machine.lcd.setLines("SOUNDSCRIBE", "READY");
    machine.paperOut.setProgress(0);
    machine.paperOut.reset();
    machine.paperIn.setFields(fieldsRef.current);

    // raycast helpers
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const pick = (event: PointerEvent, targets: THREE.Object3D[]): boolean => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, camera);
      return raycaster.intersectObjects(targets, false).length > 0;
    };
    const startTargets = [machine.spaceBar.mesh, machine.nodes["space-bar-label"]];
    const paperTargets = [machine.paperOut.mesh];

    // click vs drag discrimination (free-play orbit must not trigger actions)
    const down = { x: 0, y: 0, t: 0 };
    const onPointerDown = (e: PointerEvent) => {
      down.x = e.clientX;
      down.y = e.clientY;
      down.t = performance.now();
    };
    const onPointerUp = (e: PointerEvent) => {
      // A click is distinguished from an orbit-drag by movement, not duration
      // (a slow press-and-release with no drag is still a click).
      const isClick = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6;
      if (!isClick || !readyRef.current) return;
      const p = phaseRef.current;
      // A tap (not a drag) advances: any click during "start" begins composing;
      // in "done", clicking the ejected paper opens the letter viewer.
      if (p === "landing") beginApproachRef.current();
      else if (p === "start") beginTypingRef.current();
      else if (p === "done" && pick(e, paperTargets)) viewLetterRef.current();
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons) return; // mid-drag: no hover raycasts
      const p = phaseRef.current;
      let hot = false;
      if (p === "start") hot = pick(e, startTargets);
      else if (p === "done") hot = pick(e, paperTargets);
      renderer.domElement.style.cursor = hot ? "pointer" : "default";
    };
    const onWheel = () => {
      if (phaseRef.current === "landing" && readyRef.current) beginApproachRef.current();
    };
    // touch equivalent of the scroll nudge: a swipe on the landing advances
    const onTouchMove = () => {
      if (phaseRef.current === "landing" && readyRef.current) beginApproachRef.current();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const p = phaseRef.current;
      if (!readyRef.current) return;
      if (e.code === "Escape") {
        closeViewerRef.current();
        return;
      }
      if (p === "start" && (e.code === "Space" || e.code === "Enter")) {
        e.preventDefault();
        beginTypingRef.current();
      } else if (p === "landing" && (e.code === "Space" || e.code === "Enter")) {
        beginApproachRef.current();
      }
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("keydown", onKeyDown);

    const clock = new THREE.Clock();
    let raf = 0;
    let keyTimer = 0;
    let firstFrame = false;
    const loop = () => {
      const dt = Math.min(clock.getDelta(), 0.1);
      const t = clock.elapsedTime;

      if (camModeRef.current === "free") {
        orbit.update();
      } else {
        const driftX = phaseRef.current === "landing" ? Math.sin(t * 0.4) * 1.2 : 0;
        const driftY = phaseRef.current === "landing" ? Math.sin(t * 0.27) * 0.5 : 0;
        const a = 1 - Math.exp(-dt * 2.4);
        camPos.lerp(
          new THREE.Vector3(
            desiredPos.current.x + driftX,
            desiredPos.current.y + driftY,
            desiredPos.current.z,
          ),
          a,
        );
        camTarget.lerp(desiredTarget.current, a);
        camera.position.copy(camPos);
        camera.lookAt(camTarget);
        const overdue = performance.now() > arriveDeadlineRef.current;
        if (onArriveRef.current && (camPos.distanceTo(desiredPos.current) < 0.25 || overdue)) {
          if (overdue) {
            camPos.copy(desiredPos.current);
            camTarget.copy(desiredTarget.current);
            camera.position.copy(camPos); // apply before any arrive-cb camera handoff
            camera.lookAt(camTarget);
          }
          const cb = onArriveRef.current;
          onArriveRef.current = null;
          cb();
        }
      }

      if (phaseRef.current === "sending") {
        const ctx = audioCtxRef.current;
        if (ctx) {
          const played = Math.max(0, ctx.currentTime - playStartRef.current);
          const total = playCursorRef.current - playStartRef.current;
          const target = total > 0.05 ? Math.min(played / total, 1) : 0;
          const cur = machine.paperOut.mesh.position.z;
          machine.paperOut.setProgress(target);
          machine.paperOut.mesh.position.z = THREE.MathUtils.lerp(
            cur,
            machine.paperOut.mesh.position.z,
            1 - Math.exp(-dt * 4),
          );
        }
        machine.platen.rotation.x += dt * 2.2;
        keyTimer -= dt;
        if (keyTimer <= 0) {
          const restore = machine.pressRandomKey();
          setTimeout(restore, 90);
          keyTimer = 0.12 + Math.random() * 0.2;
        }
      }

      renderer.render(scene, camera);
      if (!firstFrame) {
        firstFrame = true;
        readyRef.current = true;
        setReady(true);
      }
      raf = requestAnimationFrame(loop);
    };
    loop();

    const onResize = () => {
      applyFraming();
      renderer.setSize(mount.clientWidth, mount.clientHeight);
    };
    window.addEventListener("resize", onResize);

    const debounceTimers = debounceRef.current;
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      orbit.dispose();
      cancelRef.current?.();
      liveSourcesRef.current.forEach((s) => {
        try {
          s.stop();
        } catch {}
      });
      replaySourceRef.current?.stop();
      audioCtxRef.current?.close();
      debounceTimers.forEach((timer) => clearTimeout(timer));
      pmrem.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------- prefetch
  const prefetchField = useCallback(
    (key: FieldKey, text: string, immediate = false) => {
      const timers = debounceRef.current;
      const existing = timers.get(key);
      if (existing) clearTimeout(existing);
      const fire = () => {
        timers.delete(key);
        if (!text.trim()) return;
        synthQueue.submit(reqFor(text), { priority: 100, coalesceKey: key }).catch(() => {});
      };
      if (immediate) fire();
      else timers.set(key, setTimeout(fire, 800));
    },
    [reqFor],
  );

  const flushPrefetch = useCallback(() => {
    const timers = debounceRef.current;
    for (const [key, timer] of timers) {
      clearTimeout(timer);
      timers.delete(key);
      const text = fieldsRef.current[key as FieldKey];
      if (text?.trim()) {
        synthQueue.submit(reqFor(text), { priority: 100, coalesceKey: key }).catch(() => {});
      }
    }
  }, [reqFor]);

  const onFieldChange = useCallback(
    (key: FieldKey, value: string) => {
      setFields((prev) => {
        const next = { ...prev, [key]: value };
        fieldsRef.current = next;
        machineRef.current?.paperIn.setFields(next);
        return next;
      });
      prefetchField(key, value);
    },
    [prefetchField],
  );

  // ------------------------------------------------------------- transitions
  const beginApproach = useCallback(() => {
    setPhaseBoth("approach");
    flyTo("start", () => {
      setPhaseBoth("start");
      machineRef.current?.spaceBar.setLabel("START");
      machineRef.current?.lcd.setLines("PRESS START", "TO COMPOSE");
      rigApiRef.current?.enterFree();
    });
  }, [flyTo]);

  const beginTyping = useCallback(() => {
    rigApiRef.current?.exitFree();
    flyTo("start");
    machineRef.current?.spaceBar.setLabel(null);
    machineRef.current?.lcd.setLines("COMPOSE", "TYPE YOUR LETTER");
    setPhaseBoth("typing");
    void ttsEngine.ensureReady().catch(() => {});
    // warm the cache for the prefilled fields while the user types the body
    FIELD_ORDER.forEach((key) => prefetchField(key, fieldsRef.current[key], true));
    setTimeout(() => textareaRef.current?.focus(), 350);
  }, [flyTo, prefetchField]);

  const viewLetter = useCallback(() => {
    if (phaseRef.current === "done" && pngUrl) setViewing(true);
  }, [pngUrl]);

  // ------------------------------------------------------------- letter tilt
  // Mouse-tracked 3D tilt + a gloss highlight that follows the cursor, giving
  // the printed letter a glossy, plastic-laminated feel.
  const handleTiltMove = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const el = tiltRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    el.style.transform = `perspective(1400px) rotateX(${(0.5 - py) * 12}deg) rotateY(${
      (px - 0.5) * 12
    }deg)`;
    const gloss = glossRef.current;
    if (gloss) {
      // a wide, soft ellipse — reads as light reflecting off the sheet, not a cursor dot
      gloss.style.background = `radial-gradient(680px 480px at ${px * 100}% ${
        py * 100
      }%, rgba(255,255,255,0.38), rgba(255,255,255,0.12) 42%, transparent 78%)`;
      gloss.style.opacity = "1";
    }
  }, []);

  const handleTiltLeave = useCallback(() => {
    const el = tiltRef.current;
    if (el) el.style.transform = "perspective(1400px) rotateX(0deg) rotateY(0deg)";
    if (glossRef.current) glossRef.current.style.opacity = "0";
  }, []);

  const closeViewer = useCallback(() => setViewing(false), []);

  const beginApproachRef = useRef(beginApproach);
  const beginTypingRef = useRef(beginTyping);
  const viewLetterRef = useRef(viewLetter);
  const closeViewerRef = useRef(closeViewer);
  useEffect(() => {
    beginApproachRef.current = beginApproach;
    beginTypingRef.current = beginTyping;
    viewLetterRef.current = viewLetter;
    closeViewerRef.current = closeViewer;
  }, [beginApproach, beginTyping, viewLetter, closeViewer]);

  // ------------------------------------------------------------- send
  const send = useCallback(async () => {
    const machine = machineRef.current;
    const text = message.trim();
    if (!machine || !text || phaseRef.current !== "typing") return;

    const ctx = (audioCtxRef.current ??= new AudioContext());
    if (ctx.state === "suspended") await ctx.resume();

    setSwallowing(true);
    machine.lcd.setLines("RECEIVING", "LETTER…");
    setTimeout(() => {
      setPhaseBoth("sending");
      setSwallowing(false);
      flyTo("output");
      machine.lcd.setLines("SENDING…", "SOUNDSCRIBE");
    }, 680);

    machine.paperOut.reset();
    machine.paperOut.setProgress(0);

    const rows = buildRows(fieldsRef.current, text);
    const activeRows = rows.filter((r) => r.text);
    const audioByRow = new Map<string, SynthResult>();
    const liveChunks: Float32Array[] = [];
    let liveSampleRate = 24000;

    // make sure every edited field is in flight, in letter order
    flushPrefetch();
    synthQueue.reprioritize(activeRows.map((r) => synthKey(reqFor(r.text))));

    playStartRef.current = ctx.currentTime + 0.85; // audio lands as the card does
    playCursorRef.current = playStartRef.current;

    let lastSource: AudioBufferSourceNode | null = null;
    const scheduleChunk = (chunk: Float32Array, sr: number) => {
      const buffer = ctx.createBuffer(1, chunk.length, sr);
      buffer.getChannelData(0).set(chunk);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      const at = Math.max(playCursorRef.current, ctx.currentTime);
      src.start(at);
      playCursorRef.current = at + buffer.duration;
      liveSourcesRef.current.push(src);
      lastSource = src;
    };

    const dateLine = new Date().toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    const drawSheet = () => {
      machine.paperOut.drawFromAudio(concatFloat32(liveChunks), liveSampleRate, {
        header: "TELEFAX TRANSMISSION…",
        footer: dateLine,
      });
    };
    const gapFor = (sr: number) => new Float32Array(Math.round(0.25 * sr));

    // `play` gates audible playback: only the body is pronounced aloud; the
    // name/address/greeting/signature run silently (still drawn as waveforms).
    const acceptRow = (rowKey: string, result: SynthResult, play: boolean) => {
      audioByRow.set(rowKey, result);
      liveChunks.push(result.audio);
      liveSampleRate = result.sampleRate;
      if (play) scheduleChunk(result.audio, result.sampleRate);
      drawSheet();
      const gap = gapFor(result.sampleRate);
      liveChunks.push(gap);
      if (play) scheduleChunk(gap, result.sampleRate);
    };

    try {
      for (let i = 0; i < activeRows.length; i++) {
        const row = activeRows[i];
        const req = reqFor(row.text);

        if (row.key === "text" && ttsEngine.stream) {
          // stream the body live; its chunks append after the cached rows
          const result = await new Promise<SynthResult>((resolve, reject) => {
            const handle = ttsEngine.stream!(req, {
              onChunk: (chunk, sr) => {
                liveSampleRate = sr;
                liveChunks.push(chunk);
                scheduleChunk(chunk, sr);
                drawSheet();
              },
              onDone: (full) => resolve(full),
              onError: (err) => reject(err),
            });
            cancelRef.current = () => handle.cancel();
          });
          audioByRow.set(row.key, result);
          const gap = gapFor(result.sampleRate);
          scheduleChunk(gap, result.sampleRate);
          liveChunks.push(gap);
        } else {
          // short fields: cached (instant in the warm case) or queued in order.
          // Silent unless it's the body (e.g. body on a non-streaming engine).
          const result = await (getCached(req) ?? synthQueue.submit(req, { priority: i }));
          acceptRow(row.key, result, row.key === "text");
        }
      }
    } catch (err) {
      console.error("[send] row loop failed, falling back:", err);
      // fallback: plain synthesize for anything not yet done, through the queue
      for (let i = 0; i < activeRows.length; i++) {
        const row = activeRows[i];
        if (audioByRow.has(row.key)) continue;
        try {
          const result = await (getCached(reqFor(row.text)) ??
            synthQueue.submit(reqFor(row.text), { priority: i }));
          acceptRow(row.key, result, row.key === "text");
        } catch (rowErr) {
          console.error(`[send] row ${row.key} lost:`, rowErr);
        }
      }
    }
    cancelRef.current = null;

    // compose letter PNG + final sheet render
    const { letterRows } = buildLetterArt(rows, audioByRow);
    // replay = the body only (name/address are silent by design)
    const bodyResult = audioByRow.get("text");
    if (bodyResult) {
      playbackRef.current = {
        audio: compressLongSilences(
          trimAudioSilence(bodyResult.audio),
          bodyResult.sampleRate,
          60,
        ),
        sampleRate: bodyResult.sampleRate,
      };
    }
    const letterCanvas = composeLetterCanvas(letterRows);
    // Hide the letter's text in the paper pixels so it can be decoded later.
    // Two channels: a JPEG/resize-tolerant watermark (survives WhatsApp-style
    // recompression) first, then the exact LSB copy — which MUST be the last
    // draw on the canvas; anything after wipes it.
    try {
      const hidden = buildLetterPayload(fieldsRef.current, text, new Date().toISOString());
      await embedLetterWatermark(letterCanvas, hidden);
      embedLetterPayload(letterCanvas, hidden);
    } catch (err) {
      console.warn("[stego] embed skipped:", err); // never block letter creation
    }
    const blob = await canvasToPngBlob(letterCanvas);
    setPngUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(blob);
    });

    const clean = compressLongSilences(
      trimAudioSilence(concatFloat32(liveChunks)),
      liveSampleRate,
      60,
    );
    machine.paperOut.drawFromAudio(clean, liveSampleRate, {
      header: "TELEFAX TRANSMISSION…",
      footer: dateLine,
    });

    // Wait for playback to genuinely finish: the last source's `onended` is
    // the ground truth; the clock estimate (+2s) is only a stall fallback.
    const remainingMs = (playCursorRef.current - ctx.currentTime) * 1000;
    await new Promise<void>((resolve) => {
      const fallback = setTimeout(resolve, Math.max(0, remainingMs) + 2000);
      if (lastSource) {
        lastSource.addEventListener("ended", () => {
          clearTimeout(fallback);
          setTimeout(resolve, 200);
        });
      }
    });
    machine.paperOut.setProgress(1);
    machine.lcd.setLines("SENT ✓", dateLine.toUpperCase());
    setStatusLine("");
    setPhaseBoth("done");
    rigApiRef.current?.enterFree();
    // let the ejected sheet land, then open the letter automatically
    setTimeout(() => {
      if (phaseRef.current === "done") setViewing(true);
    }, 900);
  }, [message, flyTo, flushPrefetch, reqFor]);

  // ------------------------------------------------------------- done actions
  const replay = useCallback(async () => {
    const ctx = audioCtxRef.current;
    const playback = playbackRef.current;
    if (!ctx || !playback) return;
    if (ctx.state === "suspended") await ctx.resume();
    replaySourceRef.current?.stop();
    const buffer = ctx.createBuffer(1, playback.audio.length, playback.sampleRate);
    buffer.getChannelData(0).set(playback.audio);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start();
    replaySourceRef.current = src;
  }, []);

  const writeAnother = useCallback(() => {
    const machine = machineRef.current;
    setViewing(false);
    setMessage("");
    machine?.paperOut.reset();
    machine?.paperOut.setProgress(0);
    machine?.lcd.setLines("COMPOSE", "TYPE YOUR LETTER");
    rigApiRef.current?.exitFree();
    flyTo("start");
    setPhaseBoth("typing");
    setTimeout(() => textareaRef.current?.focus(), 350);
  }, [flyTo]);

  // Clicking the header wordmark returns to the initial landing view.
  const resetToLanding = useCallback(() => {
    playClick();
    // stop anything still playing / streaming
    cancelRef.current?.();
    liveSourcesRef.current.forEach((s) => {
      try {
        s.stop();
      } catch {}
    });
    liveSourcesRef.current = [];
    try {
      replaySourceRef.current?.stop();
    } catch {}

    setViewing(false);
    setAboutOpen(false);
    setSwallowing(false);
    setStatusLine("");
    setMessage("");

    const machine = machineRef.current;
    machine?.spaceBar.setLabel(null);
    machine?.lcd.setLines("SOUNDSCRIBE", "READY");
    machine?.paperOut.reset();
    machine?.paperOut.setProgress(0);

    rigApiRef.current?.exitFree();
    setPhaseBoth("landing");
    flyTo("far");
  }, [flyTo]);

  // ------------------------------------------------------------- render
  const landing = phase === "landing";
  const typing = phase === "typing";

  return (
    <div className={styles.stage}>
      {/* loading screen: wordmark writing itself in over the page background */}
      <div className={`${styles.loader} ${ready ? styles.hidden : ""}`}>
        <div className={`${styles.loaderWord} ${syneTactile.className}`}>
          {WORDMARK.split("").map((ch, i) => (
            <span key={i} style={{ animationDelay: `${180 + i * 110}ms` }}>
              {ch}
            </span>
          ))}
        </div>
      </div>

      {/* wordmark + credits live BEHIND the transparent canvas */}
      <div className={`${styles.wordmarkLayer} ${landing ? "" : styles.hidden}`}>
        <div className={`${styles.wordmark} ${syneTactile.className}`}>{WORDMARK}</div>
      </div>

      {/* header — appears once the user has entered the experience */}
      <header className={`${styles.header} ${!landing && ready && !viewing ? styles.headerShown : ""}`}>
        <button
          type="button"
          className={`${styles.headerLogo} ${syneTactile.className}`}
          onClick={resetToLanding}
          aria-label="Back to start"
        >
          Soundscribe
        </button>
        <div className={styles.headerActions}>
          <MetalButton small onClick={() => setDecoderOpen(true)}>
            Decode
          </MetalButton>
          <MetalButton small onClick={() => setAboutOpen(true)}>
            About
          </MetalButton>
        </div>
      </header>

      {/* About side panel */}
      <div
        className={`${styles.aboutBackdrop} ${aboutOpen ? styles.open : ""}`}
        style={
          aboutOpen
            ? { backdropFilter: ABOUT_BACKDROP_BLUR, WebkitBackdropFilter: ABOUT_BACKDROP_BLUR }
            : undefined
        }
        onClick={() => setAboutOpen(false)}
      />
      <aside
        className={`${styles.aboutPanel} ${aboutOpen ? styles.open : ""}`}
        style={{ backdropFilter: ABOUT_PANEL_BLUR, WebkitBackdropFilter: ABOUT_PANEL_BLUR }}
        aria-hidden={!aboutOpen}
      >
        <button className={styles.aboutClose} onClick={() => setAboutOpen(false)} aria-label="Close">
          ×
        </button>
        <h2 className={`${styles.aboutTitle} ${syneTactile.className}`}>Soundscribe</h2>
        <p className={styles.aboutLede}>Your words become sound, and sound becomes ink.</p>

        <h3 className={styles.aboutH3}>What is it?</h3>
        <p>
          Write a short letter and Soundscribe reads it aloud then prints the waveform of that speech as a letter you can keep. Every letter looks and sounds a little different, because it&apos;s made from the shape of your words.
        </p>

        <h3 className={styles.aboutH3}>Where did you get this idea?</h3>
        <p>
          In 2010, Scottish artist{" "}
          <a href="https://www.flickr.com/photos/jencantwell/6637556169/in/album-72157628722284255" target="_blank" rel="noreferrer">Jen Cantwell</a> made a piece called Letter Home. It imagined a migrated bird writing home, its voice rendered as waveforms on paper. It became viral on Tumblr years later.
        </p>
        <p>
          Then 5 years ago, a developer who goes by{" "}
          <a href="https://github.com/Amustache" target="_blank" rel="noreferrer">@Amustache</a> saw the piece online and built{" "}
          <a href="https://github.com/Amustache/Cantwell" target="_blank" rel="noreferrer">Cantwell</a>: a Python CLI tool that converts text-to-speech audio into visual soundwave PDFs. He named it after her. That tool is the technical ancestor of everything here.
        </p>
        <p>
          I went through a rabbithole on soundwaves one night and found Jen&apos;s art and Amustache&apos;s github, and I thought this project needed a place where people could also write their own letter. So I built soundscribe.
        </p>

        <h3 className={styles.aboutH3}>How it&apos;s built</h3>
        <p>
          I used Cantwell as a base, but ported the whole thing from Python to TypeScript, running fully client-side in Next.js. The core algorithm stayed the same, I just rewrote it so it runs in the browser instead of a server.
        </p>
        <p>
          For the TTS I&apos;m using my own voice that I cloned with{" "}
          <a href="https://gradium.ai/?tab=tts#demos" target="_blank" rel="noreferrer">Gradium</a>, and it falls back on{" "}
          <a href="https://github.com/hexgrad/kokoro" target="_blank" rel="noreferrer">Kokoro</a> when I run out of credits lol.
        </p>
        <p>
          For the Three.js I used an open source repo from hoainho called{" "}
          <a href="https://github.com/hoainho/img2threejs" target="_blank" rel="noreferrer">img2threejs</a>.
        </p>

        <p style={{ marginTop: "1.5em", fontSize: "0.9em", opacity: 0.7 }}>
          Open source and MIT licensed.
        </p>

        <div className={styles.aboutLinks}>
          <a href="https://github.com/ainafahy/Soundscribe" target="_blank" rel="noreferrer">Source on GitHub</a>
          <a href={PORTFOLIO_URL} target="_blank" rel="noreferrer">About the author</a>
        </div>
      </aside>

      {/* Decoder overlay — upload a sound letter, reveal its hidden message */}
      <LetterDecoder open={decoderOpen} onClose={() => setDecoderOpen(false)} />

      <div
        ref={mountRef}
        className={`${styles.canvasHost} ${typing || swallowing ? styles.blurred : ""} ${
          viewing ? styles.dimmed : ""
        }`}
      />

      <div className={styles.overlay}>
        <div className={`${styles.scrollPill} ${landing && ready ? "" : styles.hidden}`} />

        {statusLine && <div className={styles.statusChip}>{statusLine}</div>}

        {(typing || swallowing) && (
          <div className={styles.letterWrap}>
            <div
              className={`${styles.letterCard} ${typing || swallowing ? styles.visible : ""} ${
                swallowing ? styles.swallow : ""
              }`}
            >
              <div className={styles.addressBlock}>
                {(["address1", "address2", "address3"] as FieldKey[]).map((key) => (
                  <input
                    key={key}
                    className={styles.fieldInput}
                    value={fields[key]}
                    placeholder={DEFAULT_FIELDS[key]}
                    onChange={(e) => onFieldChange(key, e.target.value)}
                    onBlur={() => prefetchField(key, fieldsRef.current[key], true)}
                    disabled={swallowing}
                  />
                ))}
              </div>
              <input
                className={styles.fieldInput}
                value={fields.dear}
                placeholder={DEFAULT_FIELDS.dear}
                onChange={(e) => onFieldChange("dear", e.target.value)}
                onBlur={() => prefetchField("dear", fieldsRef.current.dear, true)}
                disabled={swallowing}
              />
              <textarea
                ref={textareaRef}
                className={styles.letterBody}
                placeholder="Write your message here…"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                disabled={swallowing}
              />
              {(["conclusion", "signature"] as FieldKey[]).map((key) => (
                <input
                  key={key}
                  className={styles.fieldInput}
                  value={fields[key]}
                  placeholder={DEFAULT_FIELDS[key]}
                  onChange={(e) => onFieldChange(key, e.target.value)}
                  onBlur={() => prefetchField(key, fieldsRef.current[key], true)}
                  disabled={swallowing}
                />
              ))}
              <div className={styles.cardFooter}>
                <span className={styles.charCount}>{message.length} characters</span>
              </div>
            </div>
            <div className={`${styles.sendBar} ${swallowing ? styles.swallow : ""}`}>
              <MetalButton wide onClick={send} disabled={!message.trim() || swallowing}>
                {swallowing ? "Sending…" : "Send"}
              </MetalButton>
            </div>
          </div>
        )}

        {viewing && pngUrl && (
          <div className={styles.viewerWrap} onClick={closeViewer}>
            <div
              className={styles.letterTilt}
              ref={tiltRef}
              onMouseMove={handleTiltMove}
              onMouseLeave={handleTiltLeave}
              onClick={(e) => e.stopPropagation()}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.viewerImage} src={pngUrl} alt="Your sound letter" />
              <div className={styles.letterGrain} aria-hidden="true" />
              <div className={styles.letterGloss} ref={glossRef} aria-hidden="true" />
            </div>
            <div className={styles.viewerActions} onClick={(e) => e.stopPropagation()}>
              <MetalButton href={pngUrl} download="soundscribe-letter.png">
                Download letter
              </MetalButton>
              <MetalButton onClick={closeViewer}>Close</MetalButton>
            </div>
          </div>
        )}

        <div className={`${styles.doneBar} ${phase === "done" && !viewing ? styles.visible : ""}`}>
          <MetalButton onClick={replay}>Replay voice</MetalButton>
          <MetalButton onClick={viewLetter}>View letter</MetalButton>
          <MetalButton onClick={writeAnother}>Write another</MetalButton>
        </div>
      </div>
    </div>
  );
}
