"use client";

import React, { useEffect, useRef, useState, useCallback, useId } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { Sparkles, AlertCircle } from "lucide-react";
import {
  buildPhonemeTimeline,
  PhonemeFrame,
  sampleVisemeTimeline,
  WordTiming,
} from "../lib/visemeEngine";

// Module-level GLTF model cache with versioning to bust browser cache
const MODEL_VERSION = "20261126_v18";
const MODEL_URL = `/models/zaira.glb?v=${MODEL_VERSION}`;
const cachedGLTFs = new Map<string, GLTF>();
const gltfPromises = new Map<string, Promise<GLTF>>();

function getAvatarGLTF(loader: GLTFLoader, modelUrl: string): Promise<GLTF> {
  const cachedGLTF = cachedGLTFs.get(modelUrl);
  if (cachedGLTF) {
    return Promise.resolve(cachedGLTF);
  }
  const existingPromise = gltfPromises.get(modelUrl);
  if (existingPromise) return existingPromise;

  const gltfPromise = new Promise<GLTF>((resolve, reject) => {
      loader.load(
        modelUrl,
        (gltf) => {
          cachedGLTFs.set(modelUrl, gltf);
          resolve(gltf);
        },
        undefined,
        (err) => {
          gltfPromises.delete(modelUrl);
          reject(err);
        }
      );
  });
  gltfPromises.set(modelUrl, gltfPromise);
  return gltfPromise;
}

export interface Zaira3DAvatarProps {
  isSpeaking: boolean;
  isPaused?: boolean;
  isListening?: boolean;
  isThinking?: boolean;
  analyserNode?: AnalyserNode | null;
  audioElement?: HTMLAudioElement | null;
  wordTimings?: WordTiming[];
  spokenText?: string;
  speechGeneration?: number;
  activeWord?: string;
  mode?: "hero" | "compact";
  modelUrl?: string;
  className?: string;
  onLoaded?: () => void;
}

interface MorphMeshInfo {
  mesh: THREE.Mesh | THREE.SkinnedMesh;
  dict: { [name: string]: number };
}

const SPEECH_MORPH_TARGETS = [
  "jawOpen", "viseme_aa", "viseme_E", "viseme_I", "viseme_O", "viseme_U",
  "viseme_PP", "viseme_FF", "viseme_TH", "viseme_DD", "viseme_kk", "viseme_nn",
  "viseme_RR", "viseme_SS", "viseme_CH", "mouthClose", "mouthPressLeft",
  "mouthPressRight", "mouthRollLower", "mouthRollUpper", "mouthPucker", "mouthFunnel",
  "mouthLowerDownLeft", "mouthLowerDownRight", "mouthUpperUpLeft", "mouthUpperUpRight",
  "mouthStretchLeft", "mouthStretchRight",
] as const;

const REQUIRED_AVATAR_MORPH_TARGETS = [
  "jawOpen", "mouthClose", "mouthFunnel", "mouthPucker",
  "viseme_PP", "viseme_FF", "viseme_TH", "viseme_DD", "viseme_kk", "viseme_nn",
  "viseme_RR", "viseme_SS", "viseme_CH", "viseme_aa", "viseme_E", "viseme_I",
  "viseme_O", "viseme_U", "eyeBlinkLeft", "eyeBlinkRight", "eyeLookInLeft",
  "eyeLookOutLeft", "eyeLookInRight", "eyeLookOutRight", "eyeLookUpLeft",
  "eyeLookDownLeft", "eyeLookUpRight", "eyeLookDownRight", "browInnerUp",
  "browDownLeft", "browDownRight",
] as const;

declare global {
  interface Window {
    __ZAIRA_AVATAR_DEBUG__?: unknown;
    __ZAIRA_AVATAR_DIAGNOSTICS__?: Record<string, unknown>;
  }
}

export function Zaira3DAvatar({
  isSpeaking,
  isPaused = false,
  isListening = false,
  isThinking = false,
  analyserNode = null,
  audioElement = null,
  wordTimings = [],
  spokenText = "",
  speechGeneration = 0,
  activeWord = "",
  mode = "hero",
  modelUrl = MODEL_URL,
  className = "",
  onLoaded,
}: Zaira3DAvatarProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onLoadedRef = useRef(onLoaded);
  useEffect(() => { onLoadedRef.current = onLoaded; }, [onLoaded]);

  const [isLoading, setIsLoading] = useState<boolean>(!cachedGLTFs.has(modelUrl));
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Keep latest props in refs to prevent unnecessary Three.js teardown & re-loading
  const isSpeakingRef = useRef<boolean>(isSpeaking);
  const isPausedRef = useRef<boolean>(isPaused);
  const isListeningRef = useRef<boolean>(isListening);
  const isThinkingRef = useRef<boolean>(isThinking);
  const analyserNodeRef = useRef<AnalyserNode | null>(analyserNode);
  const audioElementRef = useRef<HTMLAudioElement | null>(audioElement);
  const phonemeTimelineRef = useRef<PhonemeFrame[]>([]);
  const activeWordRef = useRef<string>(activeWord);
  const activeWordSinceRef = useRef<number>(0);
  const speechGenStartRef = useRef<number>(0);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking;
    if (isSpeaking && speechGenStartRef.current === 0) {
      speechGenStartRef.current = performance.now();
    } else if (!isSpeaking) {
      speechGenStartRef.current = 0;
    }
  }, [isSpeaking]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    isListeningRef.current = isListening;
  }, [isListening]);

  useEffect(() => {
    isThinkingRef.current = isThinking;
  }, [isThinking]);

  useEffect(() => {
    analyserNodeRef.current = analyserNode;
    if (analyserNode) {
      freqDataRef.current = new Uint8Array(analyserNode.frequencyBinCount);
    }
  }, [analyserNode]);

  useEffect(() => {
    audioElementRef.current = audioElement;
  }, [audioElement]);

  useEffect(() => {
    if (wordTimings && wordTimings.length > 0) {
      phonemeTimelineRef.current = buildPhonemeTimeline(wordTimings);
    } else {
      phonemeTimelineRef.current = [];
    }
  }, [wordTimings, speechGeneration]);

  useEffect(() => {
    activeWordRef.current = activeWord;
    activeWordSinceRef.current = performance.now();
  }, [activeWord, spokenText, speechGeneration]);

  // Three.js internal references
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const animationLoopGenerationRef = useRef(0);
  const diagnosticId = useId();
  const animationFrameCountRef = useRef(0);
  const phonemeChangeCountRef = useRef(0);
  const lastDiagnosticPhonemeRef = useRef<string | null>(null);
  const lastCalculatedPoseRef = useRef<Record<string, number>>({});

  // Model & Rigging references
  const modelRef = useRef<THREE.Group | null>(null);
  const morphMeshesRef = useRef<MorphMeshInfo[]>([]);
  const availableMorphTargetsRef = useRef<Set<string>>(new Set());
  const missingMorphTargetsRef = useRef<string[]>([]);
  const morphTargetsValidatedRef = useRef(false);
  const warnedMissingTargetsRef = useRef<Set<string>>(new Set());
  const bonesRef = useRef<{
    head?: THREE.Bone;
    neck?: THREE.Bone;
    spine2?: THREE.Bone;
    leftArm?: THREE.Bone;
    rightArm?: THREE.Bone;
  }>({});
  const bonesRestRef = useRef<{
    headRot?: THREE.Euler;
    neckRot?: THREE.Euler;
    spine2Rot?: THREE.Euler;
  }>({});

  // Audio frequency buffer
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  // Animation state tracking
  const nextBlinkTimeRef = useRef<number>(0);
  const blinkDurationRef = useRef<number>(115);
  const isBlinkingRef = useRef<boolean>(false);
  const blinkStartRef = useRef<number>(0);
  const pendingDoubleBlinkRef = useRef<boolean>(false);
  const activePhonemeRef = useRef<string | null>(null);

  // Current smoothed blendshape values
  const currentVisemesRef = useRef<{ [name: string]: number }>({
    jawOpen: 0,
    viseme_aa: 0,
    viseme_E: 0,
    viseme_I: 0,
    viseme_O: 0,
    viseme_U: 0,
    viseme_PP: 0,
    viseme_FF: 0,
    viseme_TH: 0,
    viseme_DD: 0,
    viseme_kk: 0,
    viseme_nn: 0,
    viseme_RR: 0,
    viseme_SS: 0,
    viseme_CH: 0,
    viseme_sil: 1,
    mouthSmile: 0.10,
    mouthClose: 0,
    mouthPressLeft: 0,
    mouthPressRight: 0,
    mouthRollLower: 0,
    mouthPucker: 0,
    mouthFunnel: 0,
    mouthLowerDownLeft: 0,
    mouthLowerDownRight: 0,
    mouthStretchLeft: 0,
    mouthStretchRight: 0,
    eyeBlinkLeft: 0,
    eyeBlinkRight: 0,
    eyeSquintLeft: 0,
    eyeSquintRight: 0,
    eyeLookInLeft: 0,
    eyeLookOutLeft: 0,
    eyeLookInRight: 0,
    eyeLookOutRight: 0,
    eyeLookUpLeft: 0,
    eyeLookDownLeft: 0,
    eyeLookUpRight: 0,
    eyeLookDownRight: 0,
    browInnerUp: 0,
    browOuterUpLeft: 0,
    browOuterUpRight: 0,
    browDownLeft: 0,
    browDownRight: 0,
    cheekSquintLeft: 0,
    cheekSquintRight: 0,
  });

  // Eye saccade timing
  const nextSaccadeTimeRef = useRef<number>(0);
  const targetEyeLookX = useRef<number>(0);
  const targetEyeLookY = useRef<number>(0);

  // Helper to set a morph target value across all meshes in the model
  const setMorphTarget = useCallback((name: string, value: number) => {
    const availableTargets = availableMorphTargetsRef.current;
    const isSmileAlias = name === "mouthSmile" &&
      (availableTargets.has("mouthSmileLeft") || availableTargets.has("mouthSmileRight"));
    if (morphTargetsValidatedRef.current && !availableTargets.has(name) && !isSmileAlias) {
      if (process.env.NODE_ENV !== "production" && !warnedMissingTargetsRef.current.has(name)) {
        warnedMissingTargetsRef.current.add(name);
        console.warn(`[Zaira3D] Ignoring unavailable morph target: ${name}`);
      }
      return;
    }

    const clamped = Math.max(0, Math.min(1, value));
    currentVisemesRef.current[name] = clamped;

    const meshes = morphMeshesRef.current;
    for (let i = 0; i < meshes.length; i++) {
      const { mesh, dict } = meshes[i];
      if (!mesh.morphTargetInfluences) continue;

      // Never distort tongue mesh with speech visemes so tongue remains properly inside the mouth
      if (mesh.name.toLowerCase().includes("tongue") && (name.startsWith("viseme_") || name === "jawOpen")) {
        continue;
      }

      // Teeth should ONLY follow jawOpen and never distort or double-open with speech vowels or lip drops
      if (mesh.name.toLowerCase().includes("teeth") && (name.startsWith("viseme_") || name.startsWith("mouth"))) {
        continue;
      }

      const idx = dict[name];
      if (idx !== undefined) {
        mesh.morphTargetInfluences[idx] = clamped;
      }

      // Automatically mirror unilateral smile blendshapes if mouthSmile is requested
      if (name === "mouthSmile") {
        if (dict.mouthSmileLeft !== undefined) mesh.morphTargetInfluences[dict.mouthSmileLeft] = clamped;
        if (dict.mouthSmileRight !== undefined) mesh.morphTargetInfluences[dict.mouthSmileRight] = clamped;
      }
    }
  }, []);

  // Main Three.js Scene Setup & Model Loading
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let isDisposed = false;
    nextBlinkTimeRef.current = Date.now() + 2000;
    nextSaccadeTimeRef.current = Date.now() + 1500;

    // 1. Scene
    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // 2. Camera: Precise portrait framing for the realistic model
    // Head Y is at ~1.68m, eyes at 1.74m. Frame upper bust and head centered.
    const fov = mode === "compact" ? 28 : 30;
    const camera = new THREE.PerspectiveCamera(
      fov,
      container.clientWidth / container.clientHeight,
      0.1,
      20
    );
    // Camera positioned to frame head and tailored upper torso cleanly
    camera.position.set(0, 1.56, mode === "compact" ? 0.96 : 0.99);
    camera.lookAt(0, 1.56, 0);
    cameraRef.current = camera;

    // 3. Renderer with high-performance WebGL + soft shadow support
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      queueMicrotask(() => {
        if (!isDisposed) {
          setLoadError("WebGL 2 could not start. Check hardware acceleration and retry.");
          setIsLoading(false);
        }
      });
      return () => { isDisposed = true; };
      return;
    }
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    // Current Three.js falls back to PCFShadowMap for the removed soft variant.
    renderer.shadowMap.type = THREE.PCFShadowMap;
    rendererRef.current = renderer;

    // 4. Studio Portrait Lighting (balanced three-point lighting + soft hemisphere fill for natural skin midtones)
    const ambientLight = new THREE.AmbientLight(0xfff6ee, 0.45);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.52);
    scene.add(hemiLight);

    // Warm Key Light (upper-front-right) calibrated for soft natural skin without hot specular blowout
    const keyLight = new THREE.DirectionalLight(0xfff4ea, 1.22);
    keyLight.position.set(0.85, 2.05, 1.65);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 512;
    keyLight.shadow.mapSize.height = 512;
    keyLight.shadow.camera.near = 0.4;
    keyLight.shadow.camera.far = 5.0;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.018;
    scene.add(keyLight);

    // Cool Fill Light (front-left)
    const fillLight = new THREE.DirectionalLight(0xeef4ff, 0.78);
    fillLight.position.set(-1.15, 1.68, 1.35);
    scene.add(fillLight);

    // Specular Eye Catchlight (adds crisp lifelike gleam on clearcoat corneas)
    const eyeCatchLight = new THREE.PointLight(0xffffff, 0.55, 3.2);
    eyeCatchLight.position.set(0.22, 1.72, 1.25);
    scene.add(eyeCatchLight);

    // Clean Natural Hair / Edge Rim Light (neutral daylight white instead of saturated teal tint)
    const rimLight = new THREE.DirectionalLight(0xf1f5f9, 0.58);
    rimLight.position.set(-0.25, 2.2, -1.4);
    scene.add(rimLight);

    // Soft Neutral Bounce Light (lifts chin & collar shadows subtly)
    const bounceLight = new THREE.DirectionalLight(0xf1f5f9, 0.18);
    bounceLight.position.set(0.0, 0.6, 1.0);
    scene.add(bounceLight);

    // 5. Load 3D Model (/models/zaira.glb) with module caching to eliminate loading screens
    const loader = new GLTFLoader();
    availableMorphTargetsRef.current = new Set();
    missingMorphTargetsRef.current = [];
    morphTargetsValidatedRef.current = false;

    getAvatarGLTF(loader, modelUrl)
      .then((gltf) => {
        if (isDisposed) return;

        // Clone model with skeleton/rig intact so each canvas instance runs cleanly
        const model = SkeletonUtils.clone(gltf.scene) as THREE.Group;
        scene.add(model);
        modelRef.current = model;

        model.position.set(0, 0, 0);
        model.rotation.set(0, 0, 0);

        const morphMeshes: MorphMeshInfo[] = [];
        const bones: {
          head?: THREE.Bone;
          neck?: THREE.Bone;
          spine2?: THREE.Bone;
          leftArm?: THREE.Bone;
          rightArm?: THREE.Bone;
        } = {};

        model.traverse((child) => {
          if ((child as THREE.Mesh).isMesh || (child as THREE.SkinnedMesh).isSkinnedMesh) {
            const mesh = child as THREE.Mesh | THREE.SkinnedMesh;
            mesh.frustumCulled = false;

            if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
              morphMeshes.push({
                mesh,
                dict: mesh.morphTargetDictionary,
              });
            }

            const meshNameLower = mesh.name.toLowerCase();
            const matName = (mesh.material && !Array.isArray(mesh.material)) ? (mesh.material as THREE.Material).name.toLowerCase() : "";

            mesh.castShadow = !meshNameLower.includes("high-poly") && !meshNameLower.includes("eyelash");
            mesh.receiveShadow = true;

            // EYES: Physical wet glass clearcoat while preserving cornea alpha cutout
            if (meshNameLower.includes("high-poly") || meshNameLower.includes("eye") || matName.includes("eye")) {
              const upgradeEyeMat = (origMat: THREE.Material & Partial<Pick<THREE.MeshStandardMaterial, "map" | "normalMap" | "roughnessMap" | "alphaMap" | "roughness">>) => {
                // Retain the GLB-authored normal, roughness and alpha maps. The prior
                // reconstruction dropped those maps and applied a full clearcoat,
                // which made the eyes read as glass instead of detailed human eyes.
                const material = new THREE.MeshPhysicalMaterial();
                if (origMat instanceof THREE.MeshPhysicalMaterial) {
                  material.copy(origMat);
                } else if (origMat instanceof THREE.MeshStandardMaterial) {
                  // MeshStandardMaterial lacks MeshPhysicalMaterial-only vectors (e.g. clearcoatNormalScale)
                  THREE.MeshStandardMaterial.prototype.copy.call(material, origMat);
                } else {
                  Object.assign(material, {
                    map: origMat?.map ?? null,
                    normalMap: origMat?.normalMap ?? null,
                    roughnessMap: origMat?.roughnessMap ?? null,
                    alphaMap: origMat?.alphaMap ?? null,
                    transparent: Boolean(origMat?.transparent),
                    alphaTest: origMat?.alphaTest ?? 0.08,
                  });
                }
                material.roughness = Math.max(0.12, Number(origMat?.roughness ?? 0.14));
                material.metalness = 0;
                material.clearcoat = 0.22;
                material.clearcoatRoughness = 0.12;
                material.ior = 1.38;
                material.needsUpdate = true;
                return material;
              };
              if (Array.isArray(mesh.material)) {
                mesh.material = mesh.material.map(upgradeEyeMat);
              } else if (mesh.material) {
                mesh.material = upgradeEyeMat(mesh.material);
              }
            }
            // EYELASHES: Clean alpha testing & depth writing
            else if (meshNameLower.includes("eyelash") || matName.includes("eyelash")) {
              if (Array.isArray(mesh.material)) {
                mesh.material.forEach((m) => {
                  m.transparent = true;
                  m.alphaTest = 0.20;
                  m.depthWrite = true;
                  m.needsUpdate = true;
                });
              } else if (mesh.material) {
                mesh.material.transparent = true;
                mesh.material.alphaTest = 0.20;
                mesh.material.depthWrite = true;
                mesh.material.needsUpdate = true;
              }
            }
            // EYEBROWS: Soft natural brow strands
            else if (meshNameLower.includes("eyebrow") || matName.includes("eyebrow") || matName.includes("brow")) {
              if (Array.isArray(mesh.material)) {
                mesh.material.forEach((m) => {
                  m.transparent = true;
                  m.alphaTest = 0.16;
                  m.depthWrite = true;
                  m.needsUpdate = true;
                });
              } else if (mesh.material) {
                mesh.material.transparent = true;
                mesh.material.alphaTest = 0.16;
                mesh.material.depthWrite = true;
                mesh.material.needsUpdate = true;
              }
            }
            // HAIR: Crisp dark brunette strands with double-sided rendering
            else if (meshNameLower.includes("hair") || matName.includes("hair") || meshNameLower.includes("ponytail")) {
              if (Array.isArray(mesh.material)) {
                mesh.material.forEach((item) => {
                  const m = item as THREE.MeshStandardMaterial;
                  m.transparent = true;
                  m.alphaTest = 0.24;
                  m.depthWrite = true;
                  m.side = THREE.DoubleSide;
                  m.roughness = 0.46;
                  m.metalness = 0.0;
                  m.needsUpdate = true;
                });
              } else if (mesh.material) {
                const m = mesh.material as THREE.MeshStandardMaterial;
                m.transparent = true;
                m.alphaTest = 0.24;
                m.depthWrite = true;
                m.side = THREE.DoubleSide;
                m.roughness = 0.46;
                m.metalness = 0.0;
                m.needsUpdate = true;
              }
            }
            // EXECUTIVE BLAZER & IVORY BLOUSE: Matte wool / silk fabric
            else if (meshNameLower.includes("blazer") || meshNameLower.includes("casualsuit") || matName.includes("blazer") || matName.includes("blouse") || matName.includes("casualsuit")) {
              if (Array.isArray(mesh.material)) {
                mesh.material.forEach((item) => {
                  const m = item as THREE.MeshStandardMaterial;
                  m.roughness = 0.78;
                  m.metalness = 0.0;
                  m.side = THREE.DoubleSide;
                  m.needsUpdate = true;
                });
              } else if (mesh.material) {
                const m = mesh.material as THREE.MeshStandardMaterial;
                m.roughness = 0.78;
                m.metalness = 0.0;
                m.side = THREE.DoubleSide;
                m.needsUpdate = true;
              }
            }
            // SKIN / FACE: Use roughness=1.0 when roughnessMap is attached so map values (0.68..0.76) aren't halved!
            else if (meshNameLower === "human" || meshNameLower === "base" || matName.includes("body") || matName.includes("skin")) {
              if (Array.isArray(mesh.material)) {
                mesh.material.forEach((item) => {
                  const m = item as THREE.MeshStandardMaterial;
                  m.roughness = m.roughnessMap ? 1.0 : 0.72;
                  m.metalness = 0.0;
                  m.needsUpdate = true;
                });
              } else if (mesh.material) {
                const m = mesh.material as THREE.MeshStandardMaterial;
                m.roughness = m.roughnessMap ? 1.0 : 0.72;
                m.metalness = 0.0;
                m.needsUpdate = true;
              }
            }
            // TEETH: Soft natural off-white enamel instead of stark paper #ffffff
            else if (meshNameLower.includes("teeth")) {
              if (mesh.material && !Array.isArray(mesh.material)) {
                const m = mesh.material as THREE.MeshStandardMaterial;
                m.color.setHex(0xebe6dc);
                m.roughness = 0.35;
                m.needsUpdate = true;
              }
            }
          }

          if ((child as THREE.Bone).isBone) {
            const bone = child as THREE.Bone;
            if (bone.name === "Head") {
              bones.head = bone;
              bonesRestRef.current.headRot = bone.rotation.clone();
            } else if (bone.name === "Neck") {
              bones.neck = bone;
              bonesRestRef.current.neckRot = bone.rotation.clone();
            } else if (bone.name === "Spine2") {
              bones.spine2 = bone;
              bonesRestRef.current.spine2Rot = bone.rotation.clone();
            } else if (bone.name === "LeftArm") {
              bones.leftArm = bone;
              bone.rotateX(THREE.MathUtils.degToRad(28));
            } else if (bone.name === "RightArm") {
              bones.rightArm = bone;
              bone.rotateX(THREE.MathUtils.degToRad(28));
            } else if (bone.name === "LeftForeArm" || bone.name === "RightForeArm") {
              bone.rotateX(THREE.MathUtils.degToRad(-10));
            }
          }
        });

        morphMeshesRef.current = morphMeshes;
        bonesRef.current = bones;

        const availableMorphTargets = new Set<string>();
        for (const { dict } of morphMeshes) {
          for (const targetName of Object.keys(dict)) availableMorphTargets.add(targetName);
        }
        availableMorphTargetsRef.current = availableMorphTargets;
        morphTargetsValidatedRef.current = true;
        const missingMorphTargets = REQUIRED_AVATAR_MORPH_TARGETS.filter(
          (targetName) => !availableMorphTargets.has(targetName)
        );
        missingMorphTargetsRef.current = missingMorphTargets;
        if (process.env.NODE_ENV !== "production") {
          console.info("[Zaira3D] Discovered GLB morph targets:", [...availableMorphTargets].sort());
          if (missingMorphTargets.length > 0) {
            console.warn("[Zaira3D] GLB is missing expected facial controls:", missingMorphTargets);
          }
          if (!availableMorphTargets.has("viseme_sil")) {
            console.info("[Zaira3D] Optional morph target viseme_sil is absent; neutral uses the other mouth controls.");
          }
        }

        // Set natural resting face (mouth closed, subtle warm corporate smile)
        for (const { mesh, dict } of morphMeshes) {
          if (!mesh.morphTargetInfluences) continue;
          if (dict.mouthSmile !== undefined) mesh.morphTargetInfluences[dict.mouthSmile] = 0.10;
          if (dict.mouthSmileLeft !== undefined) mesh.morphTargetInfluences[dict.mouthSmileLeft] = 0.10;
          if (dict.mouthSmileRight !== undefined) mesh.morphTargetInfluences[dict.mouthSmileRight] = 0.10;
          if (dict.viseme_sil !== undefined) mesh.morphTargetInfluences[dict.viseme_sil] = 1.0;
          if (dict.jawOpen !== undefined) mesh.morphTargetInfluences[dict.jawOpen] = 0.0;
          if (dict.mouthOpen !== undefined) mesh.morphTargetInfluences[dict.mouthOpen] = 0.0;
        }

        setIsLoading(false);
        onLoadedRef.current?.();
      })
      .catch((err) => {
        if (isDisposed) return;
        console.error("[Zaira3D] Error loading 3D avatar GLB:", err);
        setLoadError("Unable to load 3D digital human asset.");
        setIsLoading(false);
      });

    // 6. Handle Window & Container Resizing
    const handleResize = () => {
      if (!container || !renderer || !camera) return;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0) return;

      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // 7. 60 FPS Render & Animation Loop
    const clock = new THREE.Timer();
    clock.connect(document);
    const loopGeneration = ++animationLoopGenerationRef.current;

    const animate = () => {
      if (isDisposed || loopGeneration !== animationLoopGenerationRef.current) return;
      animationFrameRef.current = requestAnimationFrame(animate);

      clock.update();
      const deltaSeconds = Math.min(clock.getDelta(), 0.1);
      const time = clock.getElapsed();
      const now = Date.now();
      // Keep the existing 60 Hz feel while making smoothing independent of
      // display refresh rate. The delta cap avoids large jumps after a stall.
      const smoothLerp = (current: number, target: number, alphaAt60Fps: number) =>
        THREE.MathUtils.lerp(
          current,
          target,
          1 - Math.pow(1 - alphaAt60Fps, deltaSeconds * 60)
        );

      // -------------------------------------------------------------
      // A. Procedural Eye Blinking (Natural intervals + occasional double-blink)
      // -------------------------------------------------------------
      if (!isBlinkingRef.current && now > nextBlinkTimeRef.current) {
        isBlinkingRef.current = true;
        blinkStartRef.current = now;
        blinkDurationRef.current = 105 + Math.random() * 35;
      }

      if (isBlinkingRef.current) {
        const elapsed = now - blinkStartRef.current;
        const progress = elapsed / blinkDurationRef.current;

        if (progress >= 1.0) {
          isBlinkingRef.current = false;
          setMorphTarget("eyeBlinkLeft", 0);
          setMorphTarget("eyeBlinkRight", 0);
          if (pendingDoubleBlinkRef.current) {
            pendingDoubleBlinkRef.current = false;
            nextBlinkTimeRef.current = now + 2400 + Math.random() * 2200;
          } else if (Math.random() < 0.18) {
            pendingDoubleBlinkRef.current = true;
            nextBlinkTimeRef.current = now + 170;
          } else {
            nextBlinkTimeRef.current = now + 2400 + Math.random() * 2200;
          }
        } else {
          const blinkValue = Math.sin(progress * Math.PI);
          setMorphTarget("eyeBlinkLeft", blinkValue);
          setMorphTarget("eyeBlinkRight", blinkValue);
        }
      }

      // -------------------------------------------------------------
      // B. Procedural Head, Posture & State Expressions
      // -------------------------------------------------------------
      const bones = bonesRef.current;
      const rests = bonesRestRef.current;

      // 1. Natural idle breathing
      const breath = Math.sin(time * 1.1) * 0.006;
      if (bones.spine2 && rests.spine2Rot) {
        bones.spine2.rotation.x = rests.spine2Rot.x + breath;
      }
      if (bones.neck && rests.neckRot) {
        bones.neck.rotation.x = rests.neckRot.x + breath * 0.35;
      }

      const isSpeakingState = isSpeakingRef.current;
      const isListeningState = isListeningRef.current;
      const isThinkingState = isThinkingRef.current;
      const analyser = analyserNodeRef.current;
      const audioEl = audioElementRef.current;
      const cur = currentVisemesRef.current;

      // Measure syllable acoustic stress scalar (NEVER used alone as lip shape!)
      let acousticScale = 1.0;
      let audioVolume = 0;
      const freqData = freqDataRef.current;
      if (isSpeakingState && analyser && freqData) {
        analyser.getByteFrequencyData(freqData);
        let energySum = 0;
        for (let b = 2; b <= 32; b++) energySum += freqData[b];
        audioVolume = energySum / (31 * 255);
        acousticScale = 0.80 + Math.min(0.38, audioVolume * 1.8);
      }

      if (bones.head && rests.headRot) {
        if (isThinkingState) {
          bones.head.rotation.x = smoothLerp(bones.head.rotation.x, rests.headRot.x - 0.025, 0.05);
          bones.head.rotation.y = smoothLerp(bones.head.rotation.y, rests.headRot.y - 0.038, 0.05);
          bones.head.rotation.z = smoothLerp(bones.head.rotation.z, rests.headRot.z + 0.024, 0.05);
          setMorphTarget("browInnerUp", smoothLerp(cur.browInnerUp || 0, 0.14, 0.08));
          setMorphTarget("browDownLeft", smoothLerp(cur.browDownLeft || 0, 0.08, 0.08));
          setMorphTarget("browDownRight", smoothLerp(cur.browDownRight || 0, 0.04, 0.08));
        } else if (isListeningState) {
          const nod = Math.sin(time * 1.15) * 0.014 + Math.sin(time * 0.42 + 1.2) * 0.004;
          const tilt = Math.sin(time * 0.48) * 0.009;
          bones.head.rotation.x = smoothLerp(bones.head.rotation.x, rests.headRot.x + nod + 0.01, 0.07);
          bones.head.rotation.y = smoothLerp(bones.head.rotation.y, rests.headRot.y + 0.008, 0.05);
          bones.head.rotation.z = smoothLerp(bones.head.rotation.z, rests.headRot.z + tilt, 0.05);
          setMorphTarget("browInnerUp", smoothLerp(cur.browInnerUp || 0, 0.07, 0.08));
          setMorphTarget("browDownLeft", smoothLerp(cur.browDownLeft || 0, 0, 0.1));
          setMorphTarget("browDownRight", smoothLerp(cur.browDownRight || 0, 0, 0.1));
        } else if (isSpeakingState) {
          const stress = acousticScale - 1.0;
          const pitch = Math.sin(time * 2.4) * 0.011 + stress * 0.018;
          const yaw = Math.sin(time * 1.15) * 0.014;
          const roll = Math.sin(time * 0.9) * 0.006;
          bones.head.rotation.x = smoothLerp(bones.head.rotation.x, rests.headRot.x + pitch, 0.08);
          bones.head.rotation.y = smoothLerp(bones.head.rotation.y, rests.headRot.y + yaw, 0.07);
          bones.head.rotation.z = smoothLerp(bones.head.rotation.z, rests.headRot.z + roll, 0.07);
        } else {
          // Two slow, incommensurate motions avoid a metronomic single sine wave.
          // Their combined range stays below about one degree in any direction.
          const floatPitch = Math.sin(time * 0.46) * 0.008 + Math.sin(time * 0.19 + 1.3) * 0.004;
          const floatYaw = Math.sin(time * 0.33 + 0.6) * 0.009 + Math.sin(time * 0.14) * 0.004;
          const floatRoll = Math.sin(time * 0.27 + 0.9) * 0.004;
          bones.head.rotation.x = smoothLerp(bones.head.rotation.x, rests.headRot.x + floatPitch, 0.05);
          bones.head.rotation.y = smoothLerp(bones.head.rotation.y, rests.headRot.y + floatYaw, 0.05);
          bones.head.rotation.z = smoothLerp(bones.head.rotation.z, rests.headRot.z + floatRoll, 0.05);
          setMorphTarget("browInnerUp", smoothLerp(cur.browInnerUp || 0, 0.0, 0.08));
          setMorphTarget("browDownLeft", smoothLerp(cur.browDownLeft || 0, 0, 0.1));
          setMorphTarget("browDownRight", smoothLerp(cur.browDownRight || 0, 0, 0.1));
        }
      }

      // -------------------------------------------------------------
      // C. Eye Gaze & Micro-Saccades (state-aware)
      // -------------------------------------------------------------
      if (now > nextSaccadeTimeRef.current) {
        nextSaccadeTimeRef.current = now + (isListeningState ? 2200 : 1500) + Math.random() * 1700;
        if (isThinkingState) {
          targetEyeLookX.current = -0.10 + (Math.random() - 0.5) * 0.04;
          targetEyeLookY.current = 0.09 + (Math.random() - 0.5) * 0.03;
        } else if (isListeningState) {
          targetEyeLookX.current = (Math.random() - 0.5) * 0.03;
          targetEyeLookY.current = (Math.random() - 0.5) * 0.02;
        } else {
          targetEyeLookX.current = (Math.random() - 0.5) * 0.07;
          targetEyeLookY.current = (Math.random() - 0.5) * 0.04;
        }
      }
      const saccadeSpeed = 0.12;
      const eyeX = targetEyeLookX.current;
      const eyeY = targetEyeLookY.current;

      setMorphTarget("eyeLookInLeft", smoothLerp(cur.eyeLookInLeft || 0, Math.max(0, eyeX), saccadeSpeed));
      setMorphTarget("eyeLookOutLeft", smoothLerp(cur.eyeLookOutLeft || 0, Math.max(0, -eyeX), saccadeSpeed));
      setMorphTarget("eyeLookInRight", smoothLerp(cur.eyeLookInRight || 0, Math.max(0, -eyeX), saccadeSpeed));
      setMorphTarget("eyeLookOutRight", smoothLerp(cur.eyeLookOutRight || 0, Math.max(0, eyeX), saccadeSpeed));

      setMorphTarget("eyeLookUpLeft", smoothLerp(cur.eyeLookUpLeft || 0, Math.max(0, eyeY), saccadeSpeed));
      setMorphTarget("eyeLookDownLeft", smoothLerp(cur.eyeLookDownLeft || 0, Math.max(0, -eyeY), saccadeSpeed));
      setMorphTarget("eyeLookUpRight", smoothLerp(cur.eyeLookUpRight || 0, Math.max(0, eyeY), saccadeSpeed));
      setMorphTarget("eyeLookDownRight", smoothLerp(cur.eyeLookDownRight || 0, Math.max(0, -eyeY), saccadeSpeed));

      // -------------------------------------------------------------
      // D. Phoneme-to-Viseme Lip Synchronization (WordBoundary -> G2P)
      // -------------------------------------------------------------
      const timeline = phonemeTimelineRef.current;
      const hasAudioSource = Boolean(audioEl?.currentSrc || audioEl?.src);
      const pausedSpeech = Boolean(
        isSpeakingState && (isPausedRef.current || (audioEl && hasAudioSource && audioEl.paused && !audioEl.ended))
      );
      const audioActive = !isPausedRef.current && (!audioEl || (!audioEl.ended && !audioEl.paused));
      let sampledWeights: Record<string, number> | null = null;
      let currentTimeMs = audioEl ? audioEl.currentTime * 1000 : 0;

      if (isSpeakingState && audioActive) {
        if (timeline.length > 0) {
          currentTimeMs = audioEl ? audioEl.currentTime * 1000 : Math.max(0, performance.now() - speechGenStartRef.current);
          const sampled = sampleVisemeTimeline(timeline, currentTimeMs, acousticScale);
          sampledWeights = sampled.weights;
          activePhonemeRef.current = sampled.activePhoneme;
        } else if (activeWordRef.current.trim().length > 0) {
          // Browser SpeechSynthesis word-boundary fallback: articulate actual phonemes of spoken word
          const wordTimeline = buildPhonemeTimeline([
            { word: activeWordRef.current, offset_ms: 0, duration_ms: 300 },
          ]);
          const wordElapsed = Math.min(295, Math.max(0, performance.now() - activeWordSinceRef.current));
          const sampled = sampleVisemeTimeline(wordTimeline, wordElapsed, 1.0);
          sampledWeights = sampled.weights;
          activePhonemeRef.current = sampled.activePhoneme;
        }
      }

      if (sampledWeights && isSpeakingState && audioActive) {
        // Each speech control is written once per frame, based on the sampled
        // audio-clock pose. Unknown optional targets are skipped by setMorphTarget.
        const browLift = Math.min(0.09, Math.max(0, acousticScale - 0.85) * 0.25);
        const cheekLift = Math.min(0.05, Math.max(0, acousticScale - 0.85) * 0.14);
        const speechTargets: Record<string, number> = {
          ...sampledWeights,
          mouthLowerDownLeft: 0,
          mouthLowerDownRight: 0,
          mouthUpperUpLeft: 0,
          mouthUpperUpRight: 0,
          mouthRollUpper: 0,
          mouthSmile: 0.07,
          browInnerUp: 0.04 + browLift,
          cheekSquintLeft: cheekLift,
          cheekSquintRight: cheekLift,
        };
        lastCalculatedPoseRef.current = { ...speechTargets };
        for (const targetName of SPEECH_MORPH_TARGETS) {
          setMorphTarget(
            targetName,
            smoothLerp(cur[targetName] ?? 0, speechTargets[targetName] ?? 0, 0.44)
          );
        }
        setMorphTarget("mouthSmile", smoothLerp(cur.mouthSmile || 0, speechTargets.mouthSmile, 0.12));
        setMorphTarget("browInnerUp", smoothLerp(cur.browInnerUp || 0, speechTargets.browInnerUp, 0.15));
        setMorphTarget("cheekSquintLeft", smoothLerp(cur.cheekSquintLeft || 0, speechTargets.cheekSquintLeft, 0.15));
        setMorphTarget("cheekSquintRight", smoothLerp(cur.cheekSquintRight || 0, speechTargets.cheekSquintRight, 0.15));
      } else if (!pausedSpeech) {
        lastCalculatedPoseRef.current = {};
        // Paused HTML audio and paused SpeechSynthesis both hold the last pose.
        // Stop, interruption and ended audio smoothly return it to neutral.
        activePhonemeRef.current = null;
        const neutralSmile = isListeningState ? 0.13 : 0.10;
        for (const targetName of SPEECH_MORPH_TARGETS) {
          setMorphTarget(targetName, smoothLerp(cur[targetName] ?? 0, 0, 0.28));
        }
        // The GLB has unilateral smile shapes, mirrored by setMorphTarget.
        setMorphTarget("mouthSmile", smoothLerp(cur.mouthSmile ?? neutralSmile, neutralSmile, 0.08));
        setMorphTarget("cheekSquintLeft", smoothLerp(cur.cheekSquintLeft || 0, 0, 0.28));
        setMorphTarget("cheekSquintRight", smoothLerp(cur.cheekSquintRight || 0, 0, 0.28));
      }

      if (typeof window !== "undefined") {
        const baseDiagnostic = {
          state: isSpeakingState ? "SPEAKING" : isListeningState ? "LISTENING" : isThinkingState ? "THINKING" : "IDLE",
          activePhoneme: activePhonemeRef.current,
          audioTimeMs: Math.round(currentTimeMs),
          audioVolume: Number(audioVolume.toFixed(3)),
          viseme_PP: Number((cur.viseme_PP || 0).toFixed(3)),
          viseme_FF: Number((cur.viseme_FF || 0).toFixed(3)),
          mouthRollLower: Number((cur.mouthRollLower || 0).toFixed(3)),
          jawOpen: Number((cur.jawOpen || 0).toFixed(3)),
          viseme_aa: Number((cur.viseme_aa || 0).toFixed(3)),
          viseme_E: Number((cur.viseme_E || 0).toFixed(3)),
          viseme_O: Number((cur.viseme_O || 0).toFixed(3)),
          viseme_U: Number((cur.viseme_U || 0).toFixed(3)),
          viseme_sil: Number((cur.viseme_sil || 0).toFixed(3)),
          eyeBlinkLeft: Number((cur.eyeBlinkLeft || 0).toFixed(3)),
        };
        window.__ZAIRA_AVATAR_DEBUG__ = baseDiagnostic;
        if (process.env.NODE_ENV !== "production") {
          animationFrameCountRef.current += 1;
          if (activePhonemeRef.current !== lastDiagnosticPhonemeRef.current) {
            phonemeChangeCountRef.current += 1;
            lastDiagnosticPhonemeRef.current = activePhonemeRef.current;
          }
          const readActual = (name: string) => {
            return morphMeshesRef.current.flatMap(({ mesh, dict }) => {
              const targetIndex = dict[name];
              const influence = targetIndex === undefined ? undefined : mesh.morphTargetInfluences?.[targetIndex];
              return influence === undefined
                ? []
                : [{ mesh: mesh.name, value: Number(influence.toFixed(4)) }];
            });
          };
          const frameDiagnostic = {
            ...baseDiagnostic,
            isSpeaking: isSpeakingState,
            isPaused: pausedSpeech,
            audioState: audioEl ? (audioEl.ended ? "ended" : audioEl.paused ? "paused" : "playing") : "no-html-audio",
            audioCurrentTime: audioEl ? Number(audioEl.currentTime.toFixed(3)) : null,
            audioDuration: audioEl && Number.isFinite(audioEl.duration) ? Number(audioEl.duration.toFixed(3)) : null,
            audioReadyState: audioEl?.readyState ?? null,
            activeWord: activeWordRef.current,
            phonemeChangeCount: phonemeChangeCountRef.current,
            audioActive,
            timelineFrameCount: timeline.length,
            calculatedMorphs: {
              ...lastCalculatedPoseRef.current,
              sampledJawOpen: sampledWeights?.jawOpen ?? null,
              sampledVisemeAA: sampledWeights?.viseme_aa ?? null,
              sampledVisemeO: sampledWeights?.viseme_O ?? null,
            },
            requestedMorphs: {
              jawOpen: currentVisemesRef.current.jawOpen ?? null,
              viseme_aa: currentVisemesRef.current.viseme_aa ?? null,
              viseme_O: currentVisemesRef.current.viseme_O ?? null,
              mouthClose: currentVisemesRef.current.mouthClose ?? null,
              mouthFunnel: currentVisemesRef.current.mouthFunnel ?? null,
              mouthPucker: currentVisemesRef.current.mouthPucker ?? null,
            },
            actualMorphsByMesh: {
              jawOpen: readActual("jawOpen"),
              viseme_aa: readActual("viseme_aa"),
              viseme_E: readActual("viseme_E"),
              viseme_I: readActual("viseme_I"),
              viseme_O: readActual("viseme_O"),
              viseme_U: readActual("viseme_U"),
              viseme_PP: readActual("viseme_PP"),
              viseme_FF: readActual("viseme_FF"),
              mouthClose: readActual("mouthClose"),
              mouthFunnel: readActual("mouthFunnel"),
              mouthPucker: readActual("mouthPucker"),
            },
            morphMeshCount: morphMeshesRef.current.length,
            meshesWithJawOpen: morphMeshesRef.current.filter(({ dict }) => dict.jawOpen !== undefined).map(({ mesh }) => mesh.name),
            animationFrameCount: animationFrameCountRef.current,
            missingMorphTargets: missingMorphTargetsRef.current,
          };
          window.__ZAIRA_AVATAR_DEBUG__ = frameDiagnostic;
          if (animationFrameCountRef.current % 6 === 0) {
            const diagnostics = window.__ZAIRA_AVATAR_DIAGNOSTICS__ ?? {};
            diagnostics[diagnosticId] = frameDiagnostic;
            window.__ZAIRA_AVATAR_DIAGNOSTICS__ = diagnostics;
          }
        }
      }

      // Render frame
      renderer.render(scene, camera);
    };

    animationFrameRef.current = requestAnimationFrame(animate);

    return () => {
      isDisposed = true;
      clock.disconnect();
      if (animationLoopGenerationRef.current === loopGeneration) {
        animationLoopGenerationRef.current += 1;
      }
      resizeObserver.disconnect();
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
        const diagnostics = window.__ZAIRA_AVATAR_DIAGNOSTICS__;
        if (diagnostics) delete diagnostics[diagnosticId];
      }
      if (renderer) {
        renderer.dispose();
      }
      if (scene) {
        scene.clear();
      }
    };
  }, [mode, modelUrl, setMorphTarget, attempt, diagnosticId]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full flex items-center justify-center overflow-hidden ${className}`}
    >
      {/* 3D WebGL Canvas */}
      <canvas
        ref={canvasRef}
        className={`w-full h-full block pointer-events-none select-none transition-opacity duration-700 ${
          isLoading ? "opacity-0" : "opacity-100"
        }`}
      />

      {/* Loading Shimmer State */}
      {isLoading && !loadError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center space-y-3 p-6 text-center animate-fadeIn z-10">
          <div className="relative w-14 h-14 flex items-center justify-center">
            <div className="absolute inset-0 rounded-full border-2 border-teal-500/20 animate-ping" />
            <div className="w-12 h-12 rounded-full border-2 border-teal-500/30 border-t-teal-400 animate-spin flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-teal-400" />
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-mono font-medium text-white">Loading Digital Human</p>
            <p className="text-[11px] text-zinc-400">Initializing 60 FPS real-time interviewer avatar...</p>
          </div>
        </div>
      )}

      {/* Load Error State */}
      {loadError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center space-y-2 p-6 text-center text-red-400 z-10">
          <AlertCircle className="w-6 h-6 text-red-400" />
          <p role="alert" className="text-xs font-mono">{loadError}</p>
          <button type="button" className="underline text-white" onClick={() => { setLoadError(null); setIsLoading(true); setAttempt(n => n + 1); }}>Retry avatar</button>
        </div>
      )}
    </div>
  );
}
