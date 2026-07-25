"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import * as BufferGeometryUtils from "three/addons/utils/BufferGeometryUtils.js";
import { AnimatePresence } from "framer-motion";
import BlockyLoader from "./BlockyLoader";
import AIInferenceLoader from "./AIInferenceLoader";
import OnboardingOverlay from "./OnboardingOverlay";
import { DEMO_MODELS, getDemoAnnotation } from "@/lib/demo-config";
import { getModelById, hasModel } from "@/lib/models";

interface ComponentData {
  mesh: THREE.Mesh;
  originalLocalPos: THREE.Vector3;
  centroid: THREE.Vector3;
}

interface ExplodedGroupData {
  originalCenter: THREE.Vector3;
  components: ComponentData[];
}

interface ExportResources {
  roots: THREE.Object3D[];
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
}

type ViewMode = "holo" | "solid";

const forEachMaterial = (
  material: THREE.Material | THREE.Material[],
  callback: (material: THREE.Material) => void
) => {
  (Array.isArray(material) ? material : [material]).forEach(callback);
};

const disposeObjectResources = (
  roots: THREE.Object3D | THREE.Object3D[]
) => {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();

  const collectMaterial = (material: THREE.Material) => {
    materials.add(material);
    Object.values(material).forEach((value) => {
      if (value instanceof THREE.Texture) {
        textures.add(value);
      }
    });
  };

  (Array.isArray(roots) ? roots : [roots]).forEach((root) => {
    root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;

      if (mesh.geometry) geometries.add(mesh.geometry);
      if (mesh.material) forEachMaterial(mesh.material, collectMaterial);

      const mats = (mesh as any).userData?.mats;
      if (mats?.solid) forEachMaterial(mats.solid, collectMaterial);
      if (mats?.holo) forEachMaterial(mats.holo, collectMaterial);

      const skeleton = (mesh as THREE.SkinnedMesh).skeleton;
      if (skeleton) skeletons.add(skeleton);
    });
  });

  skeletons.forEach((skeleton) => skeleton.dispose());
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => {
    texture.dispose();
    const image = texture.image;
    if (
      typeof ImageBitmap !== "undefined" &&
      image instanceof ImageBitmap &&
      typeof image.close === "function"
    ) {
      image.close();
    }
  });
};

interface ModelViewerProps {
  isProductionDemo: boolean;
  onClose?: () => void;
  selectedModelId?: string | null; // Optional prop to control which model is loaded
  skipOnboarding?: boolean; // Skip showing the built-in onboarding overlay
}

export default function ModelViewer({
  isProductionDemo,
  onClose,
  selectedModelId: externalSelectedModelId,
  skipOnboarding = false,
}: ModelViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("holo");
  const [prompt, setPrompt] = useState("");
  const [isExploded, setIsExploded] = useState(false);
  const [explosionDistance, setExplosionDistance] = useState(1.0);
  const [selectedObject, setSelectedObject] = useState<THREE.Object3D | null>(
    null
  );
  const [isIsolating, setIsIsolating] = useState(false);
  const [isIdentifying, setIsIdentifying] = useState(false);
  const [aiIdentifyActive, setAiIdentifyActive] = useState(false); // Track if AI identify modal is showing
  const [generateStarted, setGenerateStarted] = useState(false);
  const [inspectorData, setInspectorData] = useState({
    name: "",
    description: "",
    type: "",
  });
  const [showInspector, setShowInspector] = useState(true);
  const [annotationOverlay, setAnnotationOverlay] = useState<string | null>(
    null
  );
  const [showSplitSection, setShowSplitSection] = useState(false);
  const [showExplodedControls, setShowExplodedControls] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const isExportingRef = useRef(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const [animationFinished, setAnimationFinished] = useState(false);
  const [showAnnotatedModal, setShowAnnotatedModal] = useState(false);
  const showAnnotatedModalRef = useRef(false);
  useEffect(() => { showAnnotatedModalRef.current = showAnnotatedModal; }, [showAnnotatedModal]);
  const [annotatedImage, setAnnotatedImage] = useState<string | null>(null);
  const [showInferenceLoader, setShowInferenceLoader] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(!skipOnboarding);
  const showInferenceLoaderRef = useRef(false);
  useEffect(() => { showInferenceLoaderRef.current = showInferenceLoader; }, [showInferenceLoader]);
  const aiIdentifyActiveRef = useRef(false);
  useEffect(() => { aiIdentifyActiveRef.current = aiIdentifyActive; }, [aiIdentifyActive]);

  const [inferenceLoaderReady, setInferenceLoaderReady] = useState(false);
  const [currentDemoModelId, setCurrentDemoModelId] = useState<string | null>(null);
  const [isBottomDropdownOpen, setIsBottomDropdownOpen] = useState(false);
  const bottomDropdownRef = useRef<HTMLDivElement>(null);
  const catalogButtonRef = useRef<HTMLButtonElement>(null);
  const catalogMenuRef = useRef<HTMLDivElement>(null);
  const [showInteractionHint, setShowInteractionHint] = useState(false);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const composerRef = useRef<EffectComposer | null>(null);
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const shadowPlaneRef = useRef<THREE.Mesh | null>(null);
  const generatedObjectsRef = useRef<THREE.Object3D[]>([]);
  const hoveredObjectRef = useRef<THREE.Object3D | null>(null);
  const placeholderRef = useRef<THREE.Mesh | null>(null);
  const raycasterRef = useRef<THREE.Raycaster | null>(null);
  const mouseRef = useRef<THREE.Vector2>(new THREE.Vector2());
  const explodedGroupsRef = useRef<Map<THREE.Group, ExplodedGroupData>>(
    new Map()
  );
  const animationFrameRef = useRef<number | null>(null);
  const modelLoadGenerationRef = useRef(0);
  const activeDracoLoadersRef = useRef<Set<DRACOLoader>>(new Set());
  const activeBlobUrlsRef = useRef<Set<string>>(new Set());
  const aiRequestGenerationRef = useRef(0);
  const aiAbortControllerRef = useRef<AbortController | null>(null);
  const aiDemoTimeoutRef = useRef<number | null>(null);
  const isIsolatingRef = useRef(false);
  const selectedObjectRef = useRef<THREE.Object3D | null>(null);
  // Store AI annotations mapped by object UUID to persist session knowledge correctly
  // Key: Object UUID, Value: { annotatedImage: string, name: string, description: string, type: string }
  const annotationsCacheRef = useRef<Record<string, any>>({});
  const splitMeshLastTimeRef = useRef<number>(0); // Fix TypeScript errors
  const viewModeRef = useRef<ViewMode>("holo");
  const tooltipRef = useRef<HTMLDivElement>(null);
  const annotatedModalCloseRef = useRef<HTMLButtonElement>(null);
  const labelsRef = useRef<THREE.Sprite[]>([]);
  const [showLabels, setShowLabels] = useState(true);

  const cancelPendingAIWork = useCallback(() => {
    aiRequestGenerationRef.current += 1;
    aiAbortControllerRef.current?.abort();
    aiAbortControllerRef.current = null;
    if (aiDemoTimeoutRef.current !== null) {
      window.clearTimeout(aiDemoTimeoutRef.current);
      aiDemoTimeoutRef.current = null;
    }
  }, []);

  const handleInferenceLoaderFinished = useCallback(() => {
    setShowInferenceLoader(false);
    setInferenceLoaderReady(false);
  }, []);

  useEffect(() => {
    isIsolatingRef.current = isIsolating;
  }, [isIsolating]);

  useEffect(() => {
    selectedObjectRef.current = selectedObject;
  }, [selectedObject]);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    if (!showAnnotatedModal) return;

    annotatedModalCloseRef.current?.focus();
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowAnnotatedModal(false);
        setAiIdentifyActive(false);
      }
    };

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [showAnnotatedModal]);

  // Handle clicks outside bottom dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (bottomDropdownRef.current && !bottomDropdownRef.current.contains(event.target as Node)) {
        setIsBottomDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Show interaction hint when model loads
  useEffect(() => {
    if (modelReady && !showOnboarding) {
      setShowInteractionHint(true);
      // Auto-hide after 8 seconds
      const timer = setTimeout(() => {
        setShowInteractionHint(false);
      }, 8000);
      return () => clearTimeout(timer);
    }
  }, [modelReady, showOnboarding]);

  // Hide hint when user selects an object
  useEffect(() => {
    if (selectedObject) {
      setShowInteractionHint(false);
    }
  }, [selectedObject]);

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;

    // Cleanup any existing canvas to prevent duplicates
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    // Initialize Three.js scene
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0a0a); // Very dark grey background
    scene.fog = null; // Remove fog for clearer view
    sceneRef.current = scene;

    const getContainerSize = () => ({
      width: Math.max(container.clientWidth, 1),
      height: Math.max(container.clientHeight, 1),
    });
    const initialSize = getContainerSize();
    const camera = new THREE.PerspectiveCamera(
      60,
      initialSize.width / initialSize.height,
      0.05,
      2000
    );
    // Initialize camera position
    const DEFAULT_AZ = Math.PI / 4;
    const DEFAULT_EL = Math.PI / 6;
    const DEFAULT_R = 8;

    camera.position.set(
      DEFAULT_R * Math.cos(DEFAULT_EL) * Math.sin(DEFAULT_AZ),
      DEFAULT_R * Math.sin(DEFAULT_EL),
      DEFAULT_R * Math.cos(DEFAULT_EL) * Math.cos(DEFAULT_AZ)
    );
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(initialSize.width, initialSize.height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = false; // Disable shadows
    renderer.setClearColor(0x0a0a0a, 1); // Very dark grey
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.maxDistance = 100;
    controls.target.set(0, 0, 0);
    controls.update();
    controls.saveState();
    controlsRef.current = controls;

    // Lighting - Adjusted for light theme
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.8);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
    dirLight.position.set(10, 20, 10);
    dirLight.castShadow = false;
    // dirLight.shadow.mapSize.width = 2048;
    // dirLight.shadow.mapSize.height = 2048;
    scene.add(dirLight);

    const accentLight = new THREE.SpotLight(0x3b82f6, 2); // Orange accent
    accentLight.position.set(-10, 5, -5);
    accentLight.lookAt(0, 0, 0);
    scene.add(accentLight);

    // Grid Helper - White grid on dark background
    const gridHelper = new THREE.GridHelper(50, 50, 0xffffff, 0x666666);
    gridHelper.position.y = -4;
    gridHelper.material.opacity = 0.4;
    gridHelper.material.transparent = true;
    scene.add(gridHelper);

    // Shadow plane
    /*
    const planeGeo = new THREE.PlaneGeometry(50, 50);
    const planeMat = new THREE.ShadowMaterial({ opacity: 0.1, color: 0x1D1E15 }); // Dark shadow on light bg
    const shadowPlane = new THREE.Mesh(planeGeo, planeMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -4;
    shadowPlane.receiveShadow = false;
    shadowPlane.visible = false; // Controlled by view mode
    scene.add(shadowPlane);
    shadowPlaneRef.current = shadowPlane;
    */

    // Post-processing
    const renderScene = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(initialSize.width, initialSize.height),
      1.5,
      0.4,
      0.85
    );
    bloomPass.threshold = 0.95; // High threshold to avoid blooming the light background
    bloomPass.strength = 0.4;
    bloomPass.radius = 0.5;
    bloomPass.enabled = true;
    bloomPassRef.current = bloomPass;

    const composer = new EffectComposer(renderer);
    composer.addPass(renderScene);
    composer.addPass(bloomPass);
    composerRef.current = composer;

    // Raycaster
    const raycaster = new THREE.Raycaster();
    raycasterRef.current = raycaster;

    // Placeholder spinning wireframe rounded cube
    const roundedCubeGeometry = new THREE.BoxGeometry(2, 2, 2, 4, 4, 4);
    const wireframeMaterial = new THREE.MeshBasicMaterial({
      color: 0x1D1E15,
      wireframe: true,
      transparent: true,
      opacity: 0.6,
    });
    const placeholder = new THREE.Mesh(roundedCubeGeometry, wireframeMaterial);
    placeholder.position.set(0, 0, 0);
    scene.add(placeholder);
    placeholderRef.current = placeholder;

    // Animation loop
    let lastT = performance.now();
    const animate = () => {
      animationFrameRef.current = requestAnimationFrame(animate);

      const now = performance.now();
      const dt = Math.max(0, now - lastT);
      lastT = now;

      // Rotate placeholder if no model is loaded
      if (placeholderRef.current && generatedObjectsRef.current.length === 0) {
        placeholderRef.current.rotation.x += dt * 0.001;
        placeholderRef.current.rotation.y += dt * 0.0015;
        placeholderRef.current.visible = true;
      } else if (placeholderRef.current) {
        placeholderRef.current.visible = false;
      }

      controls.update();
      if (composerRef.current) composerRef.current.render();
    };
    animate();

    // Keep the renderer aligned with its actual container rather than the viewport.
    const resizeToContainer = () => {
      if (!cameraRef.current || !rendererRef.current || !composerRef.current)
        return;
      const { width, height } = getContainerSize();
      cameraRef.current.aspect = width / height;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(width, height);
      composerRef.current.setSize(width, height);
    };
    const resizeObserver = new ResizeObserver(resizeToContainer);
    resizeObserver.observe(container);

    // Ensure correct clear color immediately
    renderer.setClearColor(0x000000, 1);

    return () => {
      resizeObserver.disconnect();
      if (animationFrameRef.current)
        cancelAnimationFrame(animationFrameRef.current);

      modelLoadGenerationRef.current += 1;
      cancelPendingAIWork();
      activeDracoLoadersRef.current.forEach((loader) => loader.dispose());
      activeDracoLoadersRef.current.clear();
      activeBlobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      activeBlobUrlsRef.current.clear();

      controls.dispose();
      disposeObjectResources(scene);
      scene.clear();
      bloomPass.dispose();
      composer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      renderer.dispose();
      renderer.forceContextLoss();

      generatedObjectsRef.current = [];
      explodedGroupsRef.current.clear();
      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      controlsRef.current = null;
      composerRef.current = null;
      bloomPassRef.current = null;
      placeholderRef.current = null;
      raycasterRef.current = null;
    };
  }, [cancelPendingAIWork]);

  const cloneMaterialSet = (
    material: THREE.Material | THREE.Material[]
  ): THREE.Material | THREE.Material[] =>
    Array.isArray(material)
      ? material.map((entry) => entry.clone())
      : material.clone();

  const replaceMeshMaterial = (
    mesh: THREE.Mesh,
    nextMaterial: THREE.Material | THREE.Material[]
  ) => {
    const mats = (mesh as any).userData?.mats;
    const canonicalMaterials = new Set<THREE.Material>();
    if (mats?.solid) forEachMaterial(mats.solid, (material) => canonicalMaterials.add(material));
    if (mats?.holo) forEachMaterial(mats.holo, (material) => canonicalMaterials.add(material));

    forEachMaterial(mesh.material, (material) => {
      const reusedByNext = Array.isArray(nextMaterial)
        ? nextMaterial.includes(material)
        : nextMaterial === material;
      if (!reusedByNext && !canonicalMaterials.has(material)) {
        material.dispose();
      }
    });

    mesh.material = nextMaterial;
  };

  const applyMeshVisualState = (
    mesh: THREE.Mesh,
    mode: ViewMode,
    selected: THREE.Object3D | null,
    isolating: boolean,
    hovered: THREE.Object3D | null
  ) => {
    const mats = (mesh as any).userData?.mats;
    if (!mats?.solid || !mats?.holo) return;

    const canonicalMaterial =
      mode === "solid" ? mats.solid : mats.holo;
    const isSelected = selected === mesh;
    const isDimmed = isolating && selected !== null && !isSelected;
    const isHovered = hovered === mesh && !isSelected;

    if (!isSelected && !isDimmed && !isHovered) {
      replaceMeshMaterial(mesh, canonicalMaterial);
      return;
    }

    const visualMaterial = cloneMaterialSet(canonicalMaterial);
    forEachMaterial(visualMaterial, (material) => {
      if (isDimmed) {
        material.transparent = true;
        material.opacity = isHovered ? 0.25 : 0.1;
        material.depthWrite = false;
      }

      if (isSelected) {
        if (mode === "holo") {
          material.transparent = true;
          material.opacity = 1;
          if ("color" in material) {
            (material as THREE.MeshPhysicalMaterial).color.setHex(0x667eea);
          }
        } else if ("emissive" in material) {
          (material as THREE.MeshStandardMaterial).emissive.setHex(0x667eea);
          (material as THREE.MeshStandardMaterial).emissiveIntensity = 0.3;
        }
      } else if (isHovered) {
        if ("emissive" in material) {
          (material as THREE.MeshStandardMaterial).emissive.setHex(0xffffff);
          (material as THREE.MeshStandardMaterial).emissiveIntensity = 0.5;
        }
        if (mode === "solid" && "color" in material) {
          (material as THREE.MeshStandardMaterial).color.offsetHSL(0, 0, 0.2);
        }
      }
    });

    replaceMeshMaterial(mesh, visualMaterial);
  };

  const applySceneVisualState = (mode: ViewMode = viewModeRef.current) => {
    const selected = selectedObjectRef.current;
    const isolating = isIsolatingRef.current;
    const hovered = hoveredObjectRef.current;

    generatedObjectsRef.current.forEach((root) => {
      root.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          applyMeshVisualState(
            child as THREE.Mesh,
            mode,
            selected,
            isolating,
            hovered
          );
        }
      });
    });
  };

  const updatePointerPosition = (clientX: number, clientY: number) => {
    const canvas = rendererRef.current?.domElement;
    if (!canvas) return false;

    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return false;

    mouseRef.current.x = ((clientX - bounds.left) / bounds.width) * 2 - 1;
    mouseRef.current.y = -((clientY - bounds.top) / bounds.height) * 2 + 1;
    return true;
  };

  const handleMouseMove = (event: React.MouseEvent) => {
    if (
      showInferenceLoader ||
      !containerRef.current ||
      !raycasterRef.current ||
      !cameraRef.current ||
      !sceneRef.current
    )
      return;

    if (!updatePointerPosition(event.clientX, event.clientY)) return;

    // Hover effect logic
    raycasterRef.current.setFromCamera(mouseRef.current, cameraRef.current);
    const intersects = raycasterRef.current.intersectObjects(
      generatedObjectsRef.current,
      true
    );

    const intersectedObject =
      intersects.length > 0 &&
      (intersects[0].object as any).userData?.name
        ? (intersects[0].object as THREE.Mesh)
        : null;
    const previousHovered = hoveredObjectRef.current as THREE.Mesh | null;

    if (previousHovered !== intersectedObject) {
      hoveredObjectRef.current = intersectedObject;
      if (previousHovered) {
        applyMeshVisualState(
          previousHovered,
          viewModeRef.current,
          selectedObjectRef.current,
          isIsolatingRef.current,
          intersectedObject
        );
      }
      if (intersectedObject) {
        applyMeshVisualState(
          intersectedObject,
          viewModeRef.current,
          selectedObjectRef.current,
          isIsolatingRef.current,
          intersectedObject
        );
      }
    }

    containerRef.current.style.cursor = intersectedObject
      ? "pointer"
      : "default";

    if (tooltipRef.current) {
      if (intersectedObject) {
        tooltipRef.current.textContent = (intersectedObject as any).userData.name;
        tooltipRef.current.style.opacity = "1";
        tooltipRef.current.style.transform = `translate(${event.clientX + 10}px, ${
          event.clientY + 10
        }px)`;
      } else {
        tooltipRef.current.style.opacity = "0";
      }
    }
  };

  const handleClick = (event: React.MouseEvent) => {
    if (showInferenceLoader || !raycasterRef.current || !cameraRef.current || !sceneRef.current)
      return;

    if (!updatePointerPosition(event.clientX, event.clientY)) return;
    raycasterRef.current.setFromCamera(mouseRef.current, cameraRef.current);
    const intersects = raycasterRef.current.intersectObjects(
      generatedObjectsRef.current,
      true
    );

    if (intersects.length > 0) {
      const object = intersects[0].object;
      if ((object as any).userData?.name) {
        handleObjectClick(object);
      }
    }
  };

  const createDualMaterials = (
    baseColor: THREE.Color,
    roughness = 0.5,
    metalness = 0.1
  ): {
    holo: THREE.Material | THREE.Material[];
    solid: THREE.Material | THREE.Material[];
  } => {
    const holo = new THREE.MeshPhysicalMaterial({
      color: 0x3b82f6,
      wireframe: true,
      transparent: true,
      opacity: 0.8,
      emissive: 0x3b82f6,
      emissiveIntensity: 1,
      side: THREE.DoubleSide,
    });

    const solid = new THREE.MeshStandardMaterial({
      color: baseColor,
      wireframe: false,
      roughness,
      metalness,
      side: THREE.DoubleSide,
    });

    return { holo, solid };
  };

  const loadModelFromUrl = (url: string, isBlob: boolean = false) => {
    if (!sceneRef.current) return;
    if (isExportingRef.current) {
      if (isBlob && url.startsWith("blob:")) {
        URL.revokeObjectURL(url);
      }
      setExportError("Wait for the current export to finish before loading another model.");
      return;
    }

    const loadGeneration = ++modelLoadGenerationRef.current;
    cancelPendingAIWork();
    const shouldRevokeObjectUrl = isBlob && url.startsWith("blob:");
    if (shouldRevokeObjectUrl) {
      activeBlobUrlsRef.current.add(url);
    }

    setLoading(true);
    setExportError(null);
    setExportMessage(null);
    setModelReady(false);
    setAnimationFinished(false);

    const loader = new GLTFLoader();

    // Setup DRACO loader
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
    dracoLoader.setDecoderConfig({ type: 'js' }); // Explicitly use JS decoder for broader compatibility
    loader.setDRACOLoader(dracoLoader);
    activeDracoLoadersRef.current.add(dracoLoader);

    let loadResourcesReleased = false;
    const releaseLoadResources = () => {
      if (loadResourcesReleased) return;
      loadResourcesReleased = true;
      dracoLoader.dispose();
      activeDracoLoadersRef.current.delete(dracoLoader);
      if (shouldRevokeObjectUrl) {
        URL.revokeObjectURL(url);
        activeBlobUrlsRef.current.delete(url);
      }
    };

    // Clear existing models and their cached annotation data
    const previousObjects = generatedObjectsRef.current;
    previousObjects.forEach((obj) => {
      // Clear annotation data from all meshes in the object before removing
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && (child as any).userData) {
          // Clear cached annotation data (this ensures old annotations don't persist)
          delete (child as any).userData.annotatedImage;
        }
      });
      sceneRef.current!.remove(obj);
    });
    generatedObjectsRef.current = [];
    explodedGroupsRef.current.clear();
    disposeObjectResources(previousObjects);
    resetView();

    // Clear all annotation state and cached data when loading a new model
    console.log("Clearing all annotation state for new model");
    annotationsCacheRef.current = {}; // Clear central annotation cache
    setAiIdentifyActive(false);
    setShowAnnotatedModal(false);
    setAnnotatedImage(null);
    setShowInspector(false);
    setIsIdentifying(false);
    setShowInferenceLoader(false);
    setInspectorData({
      name: "",
      description: "",
      type: "",
    });
    setSelectedObject(null);
    selectedObjectRef.current = null;

    // Show placeholder when no models
    if (placeholderRef.current) {
      placeholderRef.current.visible = true;
    }

    loader.load(
      url,
      (gltf) => {
        if (
          loadGeneration !== modelLoadGenerationRef.current ||
          !sceneRef.current
        ) {
          disposeObjectResources(gltf.scene);
          releaseLoadResources();
          return;
        }

        const model = gltf.scene;
        const flatGroup = new THREE.Group();
        try {
          // Flatten hierarchy to ensure Split Mesh works correctly
          const meshes: THREE.Mesh[] = [];

          // 1. Update world matrices to capture current transforms
          model.updateMatrixWorld(true);

          // 2. Collect all meshes
          model.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              meshes.push(child as THREE.Mesh);
            }
          });
          if (meshes.length === 0) {
            throw new Error("The loaded GLB does not contain any mesh geometry.");
          }

          // 3. Move meshes to flat group, preserving world transform
          meshes.forEach((mesh) => {
            const worldMatrix = mesh.matrixWorld.clone();
            const originalMaterial = mesh.material;
            const firstMaterial = Array.isArray(originalMaterial)
              ? originalMaterial[0]
              : originalMaterial;
            const materialWithColor = firstMaterial as THREE.Material & {
              color?: THREE.Color;
            };
            const baseColor =
              materialWithColor.color?.clone() || new THREE.Color(0x00aaff);
            const mats = createDualMaterials(baseColor, 0.5, 0.2);

            // Preserve all original solid materials and release the unused fallback.
            forEachMaterial(mats.solid, (material) => material.dispose());
            mats.solid = originalMaterial;

            mesh.material = mats.solid;
            (mesh as any).userData = {
              mats,
              name: mesh.name || `Part ${meshes.length}`,
              description: "Imported Geometry",
              type: "Imported",
              annotatedImage: undefined,
            };
            mesh.castShadow = false;
            mesh.receiveShadow = false;

            flatGroup.add(mesh);
            mesh.matrix.copy(worldMatrix);
            mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
            mesh.updateMatrixWorld();
          });

          // 4. Center and scale the flat group
          const box = new THREE.Box3().setFromObject(flatGroup);
          const size = new THREE.Vector3();
          box.getSize(size);
          const center = new THREE.Vector3();
          box.getCenter(center);
          const maxDim = Math.max(size.x, size.y, size.z);
          const scale = 4 / (maxDim || 1);
          flatGroup.scale.set(scale, scale, scale);
          flatGroup.position.copy(center).multiplyScalar(-scale);
          flatGroup.updateMatrixWorld(true);

          meshes.forEach((mesh, idx) => {
            const geom = mesh.geometry;
            geom.computeBoundingBox();
            const bbox = geom.boundingBox!;
            const meshSize = new THREE.Vector3();
            bbox.getSize(meshSize);
            const meshCenter = new THREE.Vector3();
            bbox.getCenter(meshCenter);
            mesh.localToWorld(meshCenter);

            (mesh as any).userData.name = generateComponentName(
              meshCenter,
              meshSize,
              center,
              idx,
              meshes.length
            );
          });

          sceneRef.current.add(flatGroup);
          generatedObjectsRef.current.push(flatGroup);

          if (placeholderRef.current) {
            placeholderRef.current.visible = false;
          }
          controlsRef.current?.reset();
          updateViewMode(viewModeRef.current);

          if (meshes.length > 1) {
            setupMultiMeshExplodedView(flatGroup, meshes);
          }

          setModelReady(true);
        } catch (error) {
          sceneRef.current?.remove(flatGroup);
          generatedObjectsRef.current =
            generatedObjectsRef.current.filter((object) => object !== flatGroup);
          disposeObjectResources([model, flatGroup]);
          console.error("Error preparing loaded model:", error);
          setLoading(false);
          alert("Error preparing the loaded model. See console.");
        } finally {
          releaseLoadResources();
        }
      },
      undefined,
      (error) => {
        const isCurrentLoad =
          loadGeneration === modelLoadGenerationRef.current &&
          sceneRef.current !== null;
        releaseLoadResources();
        if (isCurrentLoad) {
          console.error("Error loading file:", error);
          alert("Error loading file. See console.");
          setLoading(false);
        }
      }
    );
  };

  const generateModel = async (prompt: string) => {
    if (isExportingRef.current) return;

    // Hide onboarding if active
    if (showOnboarding) setShowOnboarding(false);

    if (!sceneRef.current || !prompt.trim()) return;

    setGenerateStarted(true);
    setLoading(true);

    try {
      console.log("Searching for:", prompt);
      const searchRes = await fetch(
        `/api/search?q=${encodeURIComponent(prompt)}`
      );
      const searchData = await searchRes.json();

      if (!searchRes.ok) {
        throw new Error(
          searchData.error +
          (searchData.details
            ? `: ${JSON.stringify(searchData.details)}`
            : "") || "Search failed"
        );
      }

      if (!searchData.uid) {
        alert("No 3D model found for this prompt.");
        setLoading(false);
        return;
      }

      console.log("Found UID:", searchData.uid);
      const downloadRes = await fetch(`/api/download?uid=${searchData.uid}`);
      const downloadData = await downloadRes.json();

      if (!downloadRes.ok || !downloadData.success) {
        throw new Error(downloadData.message || "Failed to get download URL");
      }

      const modelUrl = downloadData.data?.glb?.url;

      if (!modelUrl) {
        throw new Error(
          "No downloadable GLB archive was returned for this model."
        );
      }

      console.log("Loading model from:", modelUrl);
      loadModelFromUrl(modelUrl, false);
    } catch (error) {
      console.error("Generation error:", error);
      alert(
        "Failed to generate model. " +
        (error instanceof Error ? error.message : "")
      );
      setLoading(false);
      // Keep generateStarted true so the bar stays at bottom even on error
    }
  };

  const updateViewMode = (mode: ViewMode = viewModeRef.current) => {
    if (!sceneRef.current || !bloomPassRef.current || !rendererRef.current)
      return;

    // Always disable bloom to maintain exact background color #E5E6DA
    bloomPassRef.current.enabled = false;

    sceneRef.current.background = new THREE.Color(0x0a0a0a);
    // No fog in dark mode
    rendererRef.current.setClearColor(0x0a0a0a, 1);

    // Shadows only in solid mode
    if (shadowPlaneRef.current) {
      shadowPlaneRef.current.visible = false;
    }

    applySceneVisualState(mode);
  };

  useEffect(() => {
    viewModeRef.current = viewMode;
    updateViewMode(viewMode);
  }, [viewMode]);

  const handleObjectClick = (object: THREE.Object3D) => {
    if (!sceneRef.current) return;

    const userData = (object as any).userData;
    if (!userData?.name) return;

    isolateComponent(object);
  };

  const isolateComponent = (object: THREE.Object3D) => {
    if (!sceneRef.current) return;

    if (
      selectedObjectRef.current === object &&
      isIsolatingRef.current
    ) return;

    selectedObjectRef.current = object;
    isIsolatingRef.current = true;
    hoveredObjectRef.current = null;
    setSelectedObject(object);
    setIsIsolating(true);

    const userData = (object as any).userData;
    if (object.type === "Mesh") {
      setShowSplitSection(true);
    } else {
      setShowSplitSection(false);
    }

    applySceneVisualState(viewModeRef.current);

    setInspectorData({
      name: userData.name,
      description: userData.description,
      type: userData.type,
    });

    // Load cached annotation if available
    if (userData.annotatedImage) {
      setAnnotatedImage(userData.annotatedImage);
      setShowAnnotatedModal(true);
      setAiIdentifyActive(true);
    } else {
      setAnnotatedImage(null);
      setShowAnnotatedModal(false);
      setAiIdentifyActive(false);
    }

    if (tooltipRef.current) tooltipRef.current.style.opacity = "0";
    setShowInspector(true);
  };

  const clearIsolation = () => {
    selectedObjectRef.current = null;
    isIsolatingRef.current = false;
    hoveredObjectRef.current = null;
    setSelectedObject(null);
    setIsIsolating(false);
    setShowInspector(false);
    setShowSplitSection(false);
    setAnnotationOverlay(null);
    setAnnotatedImage(null);
    setShowAnnotatedModal(false);
    setAiIdentifyActive(false);

    applySceneVisualState(viewModeRef.current);
    if (tooltipRef.current) {
      tooltipRef.current.style.opacity = "0";
    }
    if (containerRef.current) {
      containerRef.current.style.cursor = "default";
    }
  };

  const resetView = () => {
    if (!sceneRef.current) return;

    cancelPendingAIWork();
    setIsIdentifying(false);
    setShowInferenceLoader(false);
    setInferenceLoaderReady(false);

    explodedGroupsRef.current.forEach((data) => {
      data.components.forEach((component) => {
        component.mesh.position.copy(component.originalLocalPos);
      });
    });

    clearIsolation();
    setShowExplodedControls(false);
    setIsExploded(false);
    setExplosionDistance(1);
    setExportError(null);
    setExportMessage(null);

    controlsRef.current?.reset();
    controlsRef.current?.update();
  };

  // Enhanced military-specific component naming based on position, size, and geometry
  const generateComponentName = (
    centroid: THREE.Vector3,
    size: THREE.Vector3,
    modelCenter: THREE.Vector3,
    componentIndex: number,
    totalComponents: number
  ): string => {
    const relativePos = centroid.clone().sub(modelCenter);
    const normalized = relativePos.clone().normalize();

    // Position descriptors (normalized coordinates)
    const isForward = relativePos.z > 0.3;
    const isRear = relativePos.z < -0.3;
    const isTop = relativePos.y > 0.3;
    const isBottom = relativePos.y < -0.3;
    const isLeft = relativePos.x < -0.3;
    const isRight = relativePos.x > 0.3;
    const isCentral = Math.abs(relativePos.x) < 0.3 && Math.abs(relativePos.z) < 0.3;

    // Size and shape descriptors
    const volume = size.x * size.y * size.z;
    const isLarge = volume > 1.5;
    const isMedium = volume > 0.5 && volume <= 1.5;
    const isSmall = volume <= 0.5;
    const isTiny = volume < 0.1;

    const aspectRatio = Math.max(size.x, size.y, size.z) / Math.min(size.x, size.y, size.z);
    const isElongated = aspectRatio > 4;
    const isFlatHorizontal = size.y < Math.min(size.x, size.z) * 0.4;
    const isFlatVertical = (size.x < Math.min(size.y, size.z) * 0.4) || (size.z < Math.min(size.x, size.y) * 0.4);
    const isCylindrical = aspectRatio > 2.5 && !isFlatHorizontal && !isFlatVertical;

    // Identify specific military components

    // ENGINE COMPONENTS
    if (isRear && isCylindrical && isMedium) {
      return isLeft ? "Port Engine Nacelle" : isRight ? "Starboard Engine Nacelle" : "Engine Assembly";
    }
    if (isRear && isCylindrical && isSmall) {
      return "Exhaust Nozzle";
    }

    // COCKPIT / CANOPY
    if (isForward && isTop && isSmall && !isFlatHorizontal) {
      return "Cockpit Canopy";
    }
    if (isForward && isTop && isTiny) {
      return "Windscreen";
    }

    // NOSE / RADOME
    if (isForward && isCentral && isElongated) {
      return "Nose Cone (Radome)";
    }
    if (isForward && isSmall && !isTop && !isBottom) {
      return "Forward Avionics Bay";
    }

    // WING COMPONENTS
    if ((isLeft || isRight) && isFlatHorizontal && isElongated) {
      const side = isLeft ? "Port" : "Starboard";
      if (isLarge) return `${side} Wing Assembly`;
      if (isMedium) return `${side} Wing`;
      return `${side} Wing Tip`;
    }
    if ((isLeft || isRight) && isFlatHorizontal && !isElongated) {
      return isLeft ? "Port Flap" : "Starboard Aileron";
    }

    // TAIL ASSEMBLY
    if (isRear && isTop && isFlatVertical && isElongated) {
      return "Vertical Stabilizer";
    }
    if (isRear && isFlatHorizontal && !isCentral) {
      return isLeft ? "Port Horizontal Stabilizer" : "Starboard Horizontal Stabilizer";
    }
    if (isRear && isTop && isSmall) {
      return "Rudder Assembly";
    }

    // FUSELAGE SECTIONS
    if (isLarge && isCentral) {
      if (isForward) return "Forward Fuselage";
      if (isRear) return "Aft Fuselage";
      return "Center Fuselage Section";
    }
    if (isMedium && isCentral) {
      if (isForward) return "Nose Section";
      if (isRear) return "Tail Boom";
      return "Mid-Fuselage";
    }

    // WEAPONS & HARDPOINTS
    if (isBottom && isTiny && (isLeft || isRight)) {
      return isLeft ? "Port Wing Pylon" : "Starboard Wing Pylon";
    }
    if (isBottom && isSmall && isCentral) {
      return "Weapons Bay Door";
    }

    // LANDING GEAR
    if (isBottom && isSmall) {
      if (isForward) return "Nose Landing Gear Bay";
      if (isRear || isLeft || isRight) return "Main Landing Gear Well";
      return "Landing Gear Strut";
    }

    // AIR INTAKES
    if (!isTop && !isBottom && (isLeft || isRight) && isCylindrical) {
      return isLeft ? "Port Air Intake" : "Starboard Air Intake";
    }

    // AVIONICS & SENSORS
    if (isTop && isTiny) {
      return "Antenna Mount";
    }
    if (isTop && isSmall && isCentral) {
      return "Avionics Hump";
    }

    // STRUCTURAL PANELS
    if (isFlatVertical && !isElongated) {
      if (isLeft) return "Port Side Panel";
      if (isRight) return "Starboard Side Panel";
      if (isRear) return "Rear Bulkhead";
      return "Access Panel";
    }

    // GENERIC DESCRIPTIVE FALLBACKS
    if (isTop && isFlatHorizontal) {
      return "Upper Skin Panel";
    }
    if (isBottom && isFlatHorizontal) {
      return "Lower Belly Panel";
    }
    if (isForward) {
      return isTop ? "Forward Upper Assembly" : "Forward Lower Structure";
    }
    if (isRear) {
      return isTop ? "Tail Section" : "Rear Lower Structure";
    }
    if (isSmall) {
      return `Detail Component ${componentIndex + 1}`;
    }

    return `Sub-Assembly ${componentIndex + 1}`;
  };

  const handleSplitMesh = async () => {
    if (isExportingRef.current) {
      setExportError("Wait for the current export to finish before changing model geometry.");
      return;
    }

    // Use ref as fallback to ensure we have the latest selected object (especially for Bluetooth triggers)
    const currentObject = selectedObject || selectedObjectRef.current;

    if (
      !currentObject ||
      !(currentObject as THREE.Mesh).geometry ||
      !sceneRef.current
    )
      return;

    const mesh = currentObject as THREE.Mesh;
    const parent = mesh.parent;
    const geom = mesh.geometry;

    // Check if part of multi-mesh model
    let parentGroup = parent;
    let multiMeshData: ExplodedGroupData | null = null;
    while (parentGroup) {
      if (explodedGroupsRef.current.has(parentGroup as THREE.Group)) {
        multiMeshData = explodedGroupsRef.current.get(
          parentGroup as THREE.Group
        )!;
        break;
      }
      parentGroup = parentGroup.parent;
    }

    if (multiMeshData) {
      setIsExploded(true);
      applyExplodedView(
        parentGroup as THREE.Group,
        multiMeshData.components,
        multiMeshData.originalCenter,
        true
      );
      setShowExplodedControls(true);
      return;
    }

    setLoading(true);
    const splitLoadGeneration = modelLoadGenerationRef.current;

    setTimeout(() => {
      if (
        splitLoadGeneration !== modelLoadGenerationRef.current ||
        !sceneRef.current
      ) {
        return;
      }
      if (!mesh.parent) {
        setLoading(false);
        return;
      }

      // Ensure indexed
      let indexedGeom = geom;
      if (!geom.index) {
        indexedGeom = BufferGeometryUtils.mergeVertices(geom);
      }

      const index = indexedGeom.index!.array;
      const vertexCount = indexedGeom.attributes.position.count;
      const facesCount = index.length / 3;

      // Build vertex-to-faces map
      const vertToFaces: number[][] = new Array(vertexCount)
        .fill(0)
        .map(() => []);
      for (let i = 0; i < facesCount; i++) {
        vertToFaces[index[i * 3]].push(i);
        vertToFaces[index[i * 3 + 1]].push(i);
        vertToFaces[index[i * 3 + 2]].push(i);
      }

      // BFS to find connected components
      const visitedFaces = new Uint8Array(facesCount);
      const components: number[][] = [];

      for (let i = 0; i < facesCount; i++) {
        if (visitedFaces[i]) continue;

        const component: number[] = [];
        const stack = [i];
        visitedFaces[i] = 1;

        while (stack.length > 0) {
          const f = stack.pop()!;
          component.push(f);

          const a = index[f * 3];
          const b = index[f * 3 + 1];
          const c = index[f * 3 + 2];

          [a, b, c].forEach((vIdx) => {
            const neighbors = vertToFaces[vIdx];
            for (const n of neighbors) {
              if (!visitedFaces[n]) {
                visitedFaces[n] = 1;
                stack.push(n);
              }
            }
          });
        }
        components.push(component);
      }

      if (components.length <= 1) {
        if (indexedGeom !== geom) indexedGeom.dispose();
        alert(
          "Mesh is already a single continuous piece. Cannot split further."
        );
        setLoading(false);
        return;
      }

      // Calculate local geometry center for explosion origin
      const localCenter = new THREE.Vector3();
      if (indexedGeom.boundingBox) {
        indexedGeom.boundingBox.getCenter(localCenter);
      } else {
        indexedGeom.computeBoundingBox();
        indexedGeom.boundingBox!.getCenter(localCenter);
      }

      // Reconstruct meshes
      const newGroup = new THREE.Group();
      newGroup.position.copy(mesh.position);
      newGroup.rotation.copy(mesh.rotation);
      newGroup.scale.copy(mesh.scale);

      const componentData: ComponentData[] = [];

      if (parent) parent.remove(mesh);
      if (parent) parent.add(newGroup);

      const posAttr = indexedGeom.attributes.position;

      components.forEach((faceIndices, idx) => {
        const newPositions: number[] = [];

        faceIndices.forEach((f) => {
          const a = index[f * 3];
          const b = index[f * 3 + 1];
          const c = index[f * 3 + 2];

          newPositions.push(
            posAttr.getX(a),
            posAttr.getY(a),
            posAttr.getZ(a),
            posAttr.getX(b),
            posAttr.getY(b),
            posAttr.getZ(b),
            posAttr.getX(c),
            posAttr.getY(c),
            posAttr.getZ(c)
          );
        });

        const newGeo = new THREE.BufferGeometry();
        newGeo.setAttribute(
          "position",
          new THREE.Float32BufferAttribute(newPositions, 3)
        );
        newGeo.computeVertexNormals();

        const mats =
          (mesh as any).userData.mats ||
          createDualMaterials(new THREE.Color(0x00aaff));

        // Calculate component centroid and size
        const positions = newGeo.attributes.position;
        let sumX = 0,
          sumY = 0,
          sumZ = 0;
        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        let minZ = Infinity, maxZ = -Infinity;

        for (let i = 0; i < positions.count; i++) {
          const x = positions.getX(i);
          const y = positions.getY(i);
          const z = positions.getZ(i);
          sumX += x;
          sumY += y;
          sumZ += z;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
          minZ = Math.min(minZ, z);
          maxZ = Math.max(maxZ, z);
        }

        const geometryCenter = new THREE.Vector3(
          sumX / positions.count,
          sumY / positions.count,
          sumZ / positions.count
        );

        const componentSize = new THREE.Vector3(
          maxX - minX,
          maxY - minY,
          maxZ - minZ
        );

        // Generate smart component name
        const smartName = generateComponentName(
          geometryCenter,
          componentSize,
          localCenter,
          idx,
          components.length
        );

        const newMesh = new THREE.Mesh(
          newGeo,
          viewMode === "solid" ? mats.solid : mats.holo
        );
        (newMesh as any).userData = {
          name: smartName,
          description: "Component awaiting AI identification. Click 'Identify with AI' for detailed analysis.",
          type: "Aircraft Component",
          mats,
        };
        newMesh.castShadow = false;
        newMesh.receiveShadow = false;

        // Center the geometry to its own origin so rotation/scaling works from center
        newGeo.translate(
          -geometryCenter.x,
          -geometryCenter.y,
          -geometryCenter.z
        );

        // mats is already defined above (line 694), reusing it.

        // newMesh is already defined above (line 695). We are modifying it, but since it was created with newGeo BEFORE translation,
        // the geometry update (translate) will reflect in the mesh.
        // However, we need to update the userData if we wanted to change it, but the previous code set it up correctly.
        // The issue with the previous code was that newMesh was at (0,0,0) relative to parent, but geometry was offset.
        // Now geometry is centered at (0,0,0), and we will move newMesh to the centroid position.

        const localPos = geometryCenter.clone();

        componentData.push({
          mesh: newMesh,
          originalLocalPos: localPos.clone(),
          centroid: geometryCenter.clone(),
        });

        newMesh.position.copy(localPos);
        newGroup.add(newMesh);
      });

      // Store exploded view data
      explodedGroupsRef.current.set(newGroup, {
        originalCenter: localCenter,
        components: componentData,
      });

      // Clear the removed source selection before exposing the new components.
      resetView();

      // Enable exploded view
      setIsExploded(true);
      applyExplodedView(newGroup, componentData, localCenter, true);
      setShowExplodedControls(true);

      // Cleanup
      const rootIdx = generatedObjectsRef.current.indexOf(mesh);
      if (rootIdx > -1) generatedObjectsRef.current[rootIdx] = newGroup;
      replaceMeshMaterial(mesh, (mesh as any).userData.mats.solid);
      geom.dispose();
      if (indexedGeom !== geom) indexedGeom.dispose();

      setLoading(false);
    }, 100);
  };

  const applyExplodedView = (
    group: THREE.Group,
    componentData: ComponentData[],
    center: THREE.Vector3,
    active = isExploded
  ) => {
    if (!active) {
      componentData.forEach((data) => {
        data.mesh.position.copy(data.originalLocalPos);
      });
      return;
    }

    componentData.forEach((data, idx) => {
      // Calculate direction from center
      const direction = new THREE.Vector3();
      if (data.centroid) {
        direction.subVectors(data.centroid, center);
      } else {
        direction.subVectors(data.originalLocalPos, center);
      }

      const dist = direction.length();

      if (dist < 0.001) {
        const angle = (idx / componentData.length) * Math.PI * 2;
        const elevation = ((idx % 3) - 1) * 0.3;
        direction.set(
          Math.cos(angle) * Math.cos(elevation),
          Math.sin(elevation),
          Math.sin(angle) * Math.cos(elevation)
        );
      } else {
        direction.normalize();
      }

      // Convert the desired world-space distance to this group's local space.
      // This accounts for normalized parent scale and non-uniform transforms.
      group.updateWorldMatrix(true, false);
      const worldScale = new THREE.Vector3();
      group.getWorldScale(worldScale);
      const worldUnitsPerLocalUnit = Math.max(
        Math.hypot(
          direction.x * worldScale.x,
          direction.y * worldScale.y,
          direction.z * worldScale.z
        ),
        1e-6
      );
      const adjustedDistance = explosionDistance / worldUnitsPerLocalUnit;

      const offset = direction.multiplyScalar(adjustedDistance);
      data.mesh.position.copy(data.originalLocalPos).add(offset);
    });
  };

  useEffect(() => {
    explodedGroupsRef.current.forEach((data, group) => {
      applyExplodedView(group, data.components, data.originalCenter, isExploded);
    });
  }, [isExploded, explosionDistance]);

  // Watch for external model selection changes
  useEffect(() => {
    if (externalSelectedModelId && hasModel(externalSelectedModelId)) {
      const model = getModelById(externalSelectedModelId);
      if (model) {
        console.log("Loading model from external selection:", model.id, model.path);
        setCurrentDemoModelId(externalSelectedModelId);
        loadModelFromUrl(model.path, false);
        setShowOnboarding(false); // Hide onboarding when model is loaded externally
      }
    }
  }, [externalSelectedModelId]);

  useEffect(() => {
    if (modelReady && animationFinished) {
      setLoading(false);
      // Reset states for next load
      setModelReady(false);
      setAnimationFinished(false);
    }
  }, [modelReady, animationFinished]);

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !sceneRef.current || isExportingRef.current) return;

    // Hide onboarding if active
    if (showOnboarding) setShowOnboarding(false);

    const url = URL.createObjectURL(file);
    loadModelFromUrl(url, true);

    // Reset file input to allow re-uploading the same file
    if (event.target) {
      event.target.value = "";
    }
  };

  const setupMultiMeshExplodedView = (
    group: THREE.Group,
    meshes: THREE.Mesh[]
  ) => {
    const componentData: ComponentData[] = [];
    group.updateMatrixWorld();

    meshes.forEach((mesh) => {
      let localPos = new THREE.Vector3();

      if (mesh.parent === group) {
        localPos.copy(mesh.position);
      } else {
        const worldPos = new THREE.Vector3();
        mesh.getWorldPosition(worldPos);
        const groupInverse = new THREE.Matrix4()
          .copy(group.matrixWorld)
          .invert();
        localPos = worldPos.clone().applyMatrix4(groupInverse);
      }

      const meshBox = new THREE.Box3().setFromObject(mesh);
      const meshCenter = new THREE.Vector3();
      meshBox.getCenter(meshCenter);

      // Convert world center to local center relative to group
      // This ensures that when we use it for direction, it respects the group's transform
      group.worldToLocal(meshCenter);

      componentData.push({
        mesh,
        originalLocalPos: localPos.clone(),
        centroid: meshCenter.clone(),
      });
    });

    // Calculate average local center based on component centroids
    const localCenter = new THREE.Vector3();
    if (componentData.length > 0) {
      const box = new THREE.Box3();
      componentData.forEach((c) => box.expandByPoint(c.centroid));
      box.getCenter(localCenter);
    }

    explodedGroupsRef.current.set(group, {
      originalCenter: localCenter,
      components: componentData,
    });
  };

  const cloneTrackedMaterialSet = (
    material: THREE.Material | THREE.Material[],
    resources: ExportResources
  ): THREE.Material | THREE.Material[] => {
    const cloneMaterial = (entry: THREE.Material) => {
      const clonedMaterial = entry.clone();
      resources.materials.add(clonedMaterial);
      return clonedMaterial;
    };

    return Array.isArray(material)
      ? material.map(cloneMaterial)
      : cloneMaterial(material);
  };

  const createNormalizedExportRoots = (resources: ExportResources) => {
    const originalPositions = new Map<THREE.Object3D, THREE.Vector3>();
    explodedGroupsRef.current.forEach((data) => {
      data.components.forEach((component) => {
        originalPositions.set(component.mesh, component.originalLocalPos);
      });
    });

    generatedObjectsRef.current.forEach((sourceRoot) => {
      const exportRoot = sourceRoot.clone(true);
      resources.roots.push(exportRoot);
      const sourceNodes: THREE.Object3D[] = [];
      const exportNodes: THREE.Object3D[] = [];
      sourceRoot.traverse((node) => sourceNodes.push(node));
      exportRoot.traverse((node) => exportNodes.push(node));

      sourceNodes.forEach((sourceNode, index) => {
        const exportNode = exportNodes[index];
        if (!exportNode) return;

        exportNode.userData = Object.fromEntries(
          Object.entries(sourceNode.userData || {}).filter(
            ([key, value]) =>
              key !== "mats" &&
              key !== "annotatedImage" &&
              (value === null ||
                ["string", "number", "boolean"].includes(typeof value))
          )
        );

        const sourceMesh = sourceNode as THREE.Mesh;
        const exportMesh = exportNode as THREE.Mesh;
        if (!sourceMesh.isMesh || !exportMesh.isMesh) return;

        const clonedGeometry = sourceMesh.geometry.clone();
        resources.geometries.add(clonedGeometry);
        exportMesh.geometry = clonedGeometry;
        const canonicalSolid =
          (sourceMesh as any).userData?.mats?.solid || sourceMesh.material;
        exportMesh.material = cloneTrackedMaterialSet(
          canonicalSolid,
          resources
        );

        const originalPosition = originalPositions.get(sourceMesh);
        if (originalPosition) {
          exportMesh.position.copy(originalPosition);
        }
      });

      exportRoot.updateMatrixWorld(true);
    });
  };

  const disposeExportResources = (resources: ExportResources) => {
    resources.roots.forEach((root) => {
      root.clear();
    });
    resources.geometries.forEach((geometry) => geometry.dispose());
    resources.materials.forEach((material) => material.dispose());
    resources.roots.length = 0;
    resources.geometries.clear();
    resources.materials.clear();
  };

  const exportGLB = async () => {
    if (generatedObjectsRef.current.length === 0 || loading || isExporting) {
      setExportError("Load a model before exporting.");
      return;
    }

    const exportResources: ExportResources = {
      roots: [],
      geometries: new Set(),
      materials: new Set(),
    };

    isExportingRef.current = true;
    setIsExporting(true);
    setIsBottomDropdownOpen(false);
    setExportError(null);
    setExportMessage(null);

    try {
      createNormalizedExportRoots(exportResources);
      const result = await new GLTFExporter().parseAsync(
        exportResources.roots,
        {
          binary: true,
          onlyVisible: true,
        }
      );

      if (!(result instanceof ArrayBuffer)) {
        throw new Error("The exporter did not return binary GLB data.");
      }
      const magic = new Uint8Array(result, 0, 4);
      if (
        magic[0] !== 0x67 ||
        magic[1] !== 0x6c ||
        magic[2] !== 0x54 ||
        magic[3] !== 0x46
      ) {
        throw new Error("The exported file is not a valid binary GLB.");
      }

      const blob = new Blob([result], { type: "model/gltf-binary" });
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const modelName =
        DEMO_MODELS.find((model) => model.id === currentDemoModelId)?.name ||
        "seacure-model";
      const safeName = modelName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

      link.href = objectUrl;
      link.download = `${safeName || "seacure-model"}.glb`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setExportMessage("GLB export downloaded.");
    } catch (error) {
      console.error("Failed to export GLB:", error);
      setExportError(
        error instanceof Error
          ? error.message
          : "Export failed. Please try again."
      );
    } finally {
      disposeExportResources(exportResources);
      isExportingRef.current = false;
      setIsExporting(false);
    }
  };

  const identifyPart = async () => {
    // Use ref as fallback if state hasn't updated yet (e.g., after auto-selection)
    const currentObject = selectedObjectRef.current || selectedObject;

    if (
      !currentObject ||
      !rendererRef.current ||
      !sceneRef.current ||
      !cameraRef.current
    ) {
      console.error("identifyPart: Missing required references", {
        selectedObject: !!selectedObject,
        selectedObjectRef: !!selectedObjectRef.current,
        renderer: !!rendererRef.current,
        scene: !!sceneRef.current,
        camera: !!cameraRef.current,
      });
      return;
    }

    const objectName = (currentObject as any).userData?.name || currentObject.name || "Unknown";
    cancelPendingAIWork();
    const requestGeneration = aiRequestGenerationRef.current;
    setInferenceLoaderReady(false);

    if (isProductionDemo && currentDemoModelId) {
      console.log("Production Demo: Loading preloaded annotation for", objectName);
      const demoModelId = currentDemoModelId;

      // Show loader for 5 seconds to simulate AI processing
      setIsIdentifying(true);
      setShowInferenceLoader(true);

      aiDemoTimeoutRef.current = window.setTimeout(() => {
        aiDemoTimeoutRef.current = null;
        if (
          requestGeneration !== aiRequestGenerationRef.current ||
          selectedObjectRef.current !== currentObject
        ) {
          return;
        }

        // In production demo, we use the single default annotation for the model
        const annotation = getDemoAnnotation(demoModelId);

        if (annotation) {
          setInspectorData((prev) => ({
            ...prev,
            name: annotation.name,
            description: annotation.description,
            type: annotation.category,
          }));
          setAiIdentifyActive(true);
        } else {
          console.warn("No demo annotation found for model:", demoModelId);
          // Fallback
          setInspectorData((prev) => ({
            ...prev,
            name: objectName,
            description: "This is a demo part without a specific preloaded annotation.",
            type: "Demo Component",
          }));
          alert("No preloaded annotation for this model in demo mode.");
        }

        setIsIdentifying(false);
        setInferenceLoaderReady(true);
      }, 5000); // 5 second delay

      return;
    }

    console.log("identifyPart: Starting AI identification for", objectName);
    console.log("identifyPart: Object reference:", currentObject);
    console.log("identifyPart: Object UUID:", currentObject.uuid);

    // Verify object is still in the current scene (not from a previous model)
    let objectInScene = false;
    if (sceneRef.current) {
      sceneRef.current.traverse((child) => {
        if (child === currentObject || child.uuid === currentObject.uuid) {
          objectInScene = true;
        }
      });
    }
    console.log("identifyPart: Object is in current scene:", objectInScene);

    if (!objectInScene) {
      console.error("identifyPart: Object is not in current scene - may be from old model, skipping cache check");
    } else {
      // Check central cache using Object UUID
      // This is more reliable than userData which might persist or get confused
      const cachedData = annotationsCacheRef.current[currentObject.uuid];
      console.log("identifyPart: Checking central cache for UUID:", currentObject.uuid);
      console.log("identifyPart: Cached data exists:", !!cachedData);

      if (cachedData && cachedData.annotatedImage) {
        console.log("identifyPart: Using cached result from central store for", objectName);
        setAnnotatedImage(cachedData.annotatedImage);
        setShowAnnotatedModal(true);
        setAiIdentifyActive(true); // Mark as active so button can close it
        return;
      }
    }

    console.log("identifyPart: No cache found or object not in scene - will run AI identification for", objectName);

    setIsIdentifying(true);
    setShowInferenceLoader(true);
    const abortController = new AbortController();
    aiAbortControllerRef.current = abortController;

    try {
      // 1. Capture Image
      // Ensure we render the current isolated view first
      if (composerRef.current) composerRef.current.render();
      else rendererRef.current.render(sceneRef.current, cameraRef.current);

      const screenshot = rendererRef.current.domElement.toDataURL("image/jpeg", 0.8);

      console.log("identifyPart: Screenshot captured, size:", screenshot.length);

      // 2. Gather Mesh Data
      const mesh = currentObject as THREE.Mesh;
      const geometry = mesh.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const size = new THREE.Vector3();
      box.getSize(size);
      const center = new THREE.Vector3();
      box.getCenter(center);

      const meshAnalysis = {
        name: (mesh as any).userData.name || "Unknown Part",
        position: mesh.position,
        size: { width: size.x, height: size.y, depth: size.z },
        vertexCount: geometry.attributes.position.count,
        centerPoint: center,
      };

      console.log("identifyPart: Mesh analysis prepared", meshAnalysis);

      // 3. Call API
      const selectedModelName = DEMO_MODELS.find(
        (model) => model.id === currentDemoModelId
      )?.name;
      const modelTypeHint =
        selectedModelName || prompt.trim() || "Imported 3D model";
      const searchQueryHint = prompt.trim() || selectedModelName || "";

      console.log("identifyPart: Calling AI API...");
      const res = await fetch("/api/ai-explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortController.signal,
        body: JSON.stringify({
          meshAnalysis,
          modelType: modelTypeHint,
          meshImage: screenshot,
          searchQuery: searchQueryHint,
        }),
      });

      console.log("identifyPart: API response status:", res.status);

      if (!res.ok) {
        const errorPayload = await res.json().catch(() => null);
        throw new Error(
          errorPayload?.error || `API request failed with status ${res.status}`
        );
      }

      const data = await res.json();
      if (
        requestGeneration !== aiRequestGenerationRef.current ||
        selectedObjectRef.current !== currentObject
      ) {
        return;
      }
      console.log("identifyPart: API response received", data);

      if (data.error) throw new Error(data.error);

      // Debug logging
      console.log("API Response received:", {
        hasAnnotatedImage: !!data.annotatedImage,
        annotatedImageLength: data.annotatedImage?.length || 0,
        annotatedImagePreview: data.annotatedImage?.substring(0, 100) || "none",
      });

      // 4. Update Inspector
      setInspectorData((prev) => ({
        ...prev,
        name: data.name,
        description: data.description,
        type: data.category,
        annotatedImage: data.annotatedImage || null,
      }));

      // 5. Cache data in central store
      if (currentObject) {
        const objectName = (currentObject as any).userData?.name || currentObject.name || "Unknown";
        console.log("identifyPart: Caching annotation data to central store for UUID:", currentObject.uuid);

        annotationsCacheRef.current[currentObject.uuid] = {
          name: data.name,
          description: data.description,
          type: data.category,
          annotatedImage: data.annotatedImage || null,
        };

        // Also update userData for fallback/inspector compatibility
        (currentObject as any).userData = {
          ...(currentObject as any).userData,
          name: data.name,
          description: data.description,
          type: data.category,
          annotatedImage: data.annotatedImage || null,
        };
        console.log("identifyPart: Cache saved - annotatedImage length:", data.annotatedImage?.length || 0);
      } else {
        console.error("identifyPart: Cannot cache - currentObject is null");
      }

      // 6. Show annotated image if available
      if (data.annotatedImage) {
        console.log("identifyPart: Setting annotated image and opening modal");
        setAnnotatedImage(data.annotatedImage);
        setShowAnnotatedModal(true);
        setAiIdentifyActive(true); // Mark as active so button can close it
      } else {
        console.log("identifyPart: No annotated image in response");
      }
    } catch (error) {
      if (
        abortController.signal.aborted ||
        requestGeneration !== aiRequestGenerationRef.current
      ) {
        return;
      }
      console.error("identifyPart: Error during AI identification:", error);

      // Fallback: Show basic info without AI
      setInspectorData((prev) => ({
        ...prev,
        name: (currentObject as any).userData?.name || "Unknown Part",
        description: "AI identification failed. Please try again or check your API configuration.",
        type: "Unknown",
      }));
    } finally {
      if (requestGeneration === aiRequestGenerationRef.current) {
        aiAbortControllerRef.current = null;
        setIsIdentifying(false);
        setInferenceLoaderReady(true);
      }
    }
  };

  const handleDemoSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const modelId = e.target.value;
    if (!modelId || isExportingRef.current) return;

    // Hide onboarding if active
    if (showOnboarding) setShowOnboarding(false);

    // Try to use model registry first, fallback to DEMO_MODELS for compatibility
    let model: { path: string; name?: string; displayName?: string } | undefined = getModelById(modelId);
    if (!model) {
      model = DEMO_MODELS.find(m => m.id === modelId);
    }

    if (model) {
      console.log("Loading demo model:", model.name || model.displayName, model.path);
      setCurrentDemoModelId(modelId);
      loadModelFromUrl(model.path, false);
    } else {
      console.error("Model not found in registry:", modelId);
    }
  };

  // Helper for Onboarding overlay to trigger demo select
  const handleOnboardingDemoSelect = (modelId: string) => {
    if (!modelId || isExportingRef.current) return;
    setShowOnboarding(false);

    // Try to use model registry first, fallback to DEMO_MODELS for compatibility
    let model: { path: string; name?: string; displayName?: string } | undefined = getModelById(modelId);
    if (!model) {
      model = DEMO_MODELS.find(m => m.id === modelId);
    }

    if (model) {
      console.log("Loading demo model:", model.name || model.displayName, model.path);
      setCurrentDemoModelId(modelId);
      loadModelFromUrl(model.path, false);
    } else {
      console.error("Model not found in registry:", modelId);
    }
  };

  const handleCatalogMenuKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>
  ) => {
    const items = Array.from(
      catalogMenuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]'
      ) || []
    );
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === "Escape") {
      event.preventDefault();
      setIsBottomDropdownOpen(false);
      catalogButtonRef.current?.focus();
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex =
        currentIndex < 0
          ? direction > 0
            ? 0
            : items.length - 1
          : (currentIndex + direction + items.length) % items.length;
      items[nextIndex]?.focus();
    }
  };

  return (
    <div className="absolute inset-0 bg-black z-0">
      <div className="w-full h-full relative">
        {/* Onboarding Overlay */}
        {showOnboarding && (
          <OnboardingOverlay
            isDemoMode={isProductionDemo}
            onSelectDemo={handleOnboardingDemoSelect}
          />
        )}

        {/* Top Controls */}
        <div className="absolute top-0 left-0 w-full z-10 p-4 flex justify-end items-center pointer-events-none">
          {!showInferenceLoader && (
            <div className="relative flex items-center gap-2 pointer-events-auto">
              {/* Model Catalog Dropdown */}
              <div className="relative" ref={bottomDropdownRef}>
                <button
                  ref={catalogButtonRef}
                  id="model-catalog-trigger"
                  type="button"
                  disabled={isExporting || loading}
                  aria-haspopup="menu"
                  aria-expanded={isBottomDropdownOpen}
                  aria-controls="model-catalog-menu"
                  onClick={() => setIsBottomDropdownOpen((open) => !open)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setIsBottomDropdownOpen(true);
                      window.requestAnimationFrame(() => {
                        catalogMenuRef.current
                          ?.querySelector<HTMLButtonElement>(
                            '[role="menuitemradio"]'
                          )
                          ?.focus();
                      });
                    }
                  }}
                  className="h-8 px-4 bg-[#2a2b22] border border-white/20 text-[#E5E6DA] text-[10px] font-bold uppercase tracking-wider cursor-pointer hover:border-[#3B82F6] transition-all duration-200 min-w-[280px] flex items-center justify-between gap-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-white/20"
                  style={{ fontFamily: 'monospace' }}
                >
                  <span>{currentDemoModelId ? DEMO_MODELS.find(m => m.id === currentDemoModelId)?.name.toUpperCase() : 'SELECT A MODEL'}</span>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className={`transition-transform ${isBottomDropdownOpen ? 'rotate-180' : ''}`}>
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>
                {isBottomDropdownOpen && (
                  <div
                    ref={catalogMenuRef}
                    id="model-catalog-menu"
                    role="menu"
                    aria-labelledby="model-catalog-trigger"
                    onKeyDown={handleCatalogMenuKeyDown}
                    className="absolute top-full left-0 mt-1 bg-[#2a2b22] border border-white/20 rounded min-w-[280px] max-h-[300px] overflow-y-auto z-50"
                  >
                    <div
                      role="presentation"
                      className="px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#E5E6DA]/50 border-b border-white/10"
                    >
                      Available Models
                    </div>
                    {DEMO_MODELS.map((model) => (
                      <button
                        key={model.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={currentDemoModelId === model.id}
                        className={`block w-full px-4 py-2 text-left text-[10px] font-bold uppercase tracking-wider cursor-pointer ${currentDemoModelId === model.id ? 'bg-[#3B82F6] text-white' : 'text-[#E5E6DA] hover:bg-[#3a3b32]'}`}
                        onClick={() => {
                          handleOnboardingDemoSelect(model.id);
                          setIsBottomDropdownOpen(false);
                          catalogButtonRef.current?.focus();
                        }}
                      >
                        {model.name.toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 bg-[#2a2b22] border border-white/20 p-1 backdrop-blur-md h-[32px]">
                <button
                  type="button"
                  aria-pressed={viewMode === "holo"}
                  onClick={() => {
                    viewModeRef.current = "holo";
                    setViewMode("holo");
                  }}
                  className={`h-full px-3 py-1 text-[10px] font-bold uppercase tracking-wide transition-colors cursor-pointer flex items-center justify-center ${viewMode === "holo"
                    ? "bg-[#3B82F6] text-white"
                    : "bg-transparent text-white/70 hover:bg-white/10 hover:text-white"
                    }`}
                >
                  Wireframe
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === "solid"}
                  onClick={() => {
                    viewModeRef.current = "solid";
                    setViewMode("solid");
                  }}
                  className={`h-full px-3 py-1 text-[10px] font-bold uppercase tracking-wide transition-colors cursor-pointer flex items-center justify-center ${viewMode === "solid"
                    ? "bg-[#3B82F6] text-white"
                    : "bg-transparent text-white/70 hover:bg-white/10 hover:text-white"
                    }`}
                >
                  Solid
                </button>
              </div>
              <Link
                href={`/simulation?asset=${currentDemoModelId || 'demo-2'}`}
                aria-disabled={isExporting}
                aria-label={`Start simulation with ${
                  DEMO_MODELS.find((model) => model.id === currentDemoModelId)
                    ?.name || "A-10 Thunderbolt II"
                }`}
                onClick={(event) => {
                  if (isExporting) event.preventDefault();
                }}
                className={`pointer-events-auto h-[32px] px-3 bg-[#3B82F6] border border-[#3B82F6] text-white text-[10px] font-bold hover:bg-[#2563EB] transition-colors flex items-center gap-1.5 uppercase tracking-wide ${
                  isExporting
                    ? "cursor-not-allowed opacity-40"
                    : "cursor-pointer"
                }`}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  stroke="none"
                  aria-hidden="true"
                >
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                Start Simulation
              </Link>
              <button
                type="button"
                onClick={exportGLB}
                disabled={
                  isExporting ||
                  loading ||
                  generatedObjectsRef.current.length === 0
                }
                aria-label={isExporting ? "Exporting model" : "Export model as GLB"}
                className="h-[32px] px-3 bg-[#2a2b22] border border-white/20 text-white text-[10px] font-bold hover:border-[#3B82F6] transition-colors flex items-center gap-1.5 uppercase tracking-wide cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:border-white/20"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                {isExporting ? "Exporting..." : "Export"}
              </button>
              <button
                type="button"
                onClick={resetView}
                aria-label="Reset camera and model view"
                className="h-[32px] px-3 bg-[#2a2b22] border border-white/20 text-white text-[10px] font-bold hover:border-[#3B82F6] transition-colors flex items-center gap-1.5 uppercase tracking-wide cursor-pointer"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 12" />
                </svg>
                Reset
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="h-[42px] px-3 bg-white text-[#1D1E15] text-[10px] font-bold hover:bg-[#3B82F6] hover:text-white transition-colors uppercase tracking-wide cursor-pointer rounded-lg border border-[#1D1E15]"
                >
                  Close
                </button>
              )}
              {exportError && (
                <div
                  role="alert"
                  className="absolute right-0 top-full mt-2 max-w-sm border border-red-400/50 bg-[#1D1E15] px-3 py-2 text-[10px] normal-case tracking-normal text-red-200 shadow-xl"
                >
                  {exportError}
                </div>
              )}
              {!exportError && exportMessage && (
                <div
                  role="status"
                  className="absolute right-0 top-full mt-2 max-w-sm border border-[#10B981]/50 bg-[#1D1E15] px-3 py-2 text-[10px] normal-case tracking-normal text-[#A7F3D0] shadow-xl"
                >
                  {exportMessage}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Generate Prompt Bar - Hidden completely since we have catalog dropdown at top */}
        {!showOnboarding && !isProductionDemo && (
          <div className="absolute bottom-0 left-0 w-full z-10 p-4 pointer-events-none">
            <div className="max-w-2xl mx-auto pointer-events-auto">
              <div className="bg-white border border-[#1D1E15] backdrop-blur-md p-1.5 flex gap-2 items-center shadow-lg">
                {false ? (
                  <div className="flex-1 relative" ref={bottomDropdownRef}>
                    <button
                      type="button"
                      onClick={() => setIsBottomDropdownOpen(!isBottomDropdownOpen)}
                      className="w-full bg-[#1D1E15] border border-[#1D1E15] text-[#E5E6DA] text-[10px] font-mono px-3 py-2 rounded outline-none focus:border-[#3B82F6] transition-colors flex items-center justify-between hover:bg-[#1D1E15]/90"
                    >
                      <span className={currentDemoModelId ? "text-[#E5E6DA]" : "text-[#E5E6DA]/60"}>
                        {currentDemoModelId
                          ? DEMO_MODELS.find(m => m.id === currentDemoModelId)?.name
                          : "Select a Demo Model"}
                      </span>
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className={`transition-transform duration-200 ${isBottomDropdownOpen ? "rotate-180" : ""}`}
                      >
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    </button>

                    {isBottomDropdownOpen && (
                      <div className="absolute bottom-full left-0 right-0 mb-1 bg-[#1D1E15] border border-[#1D1E15] rounded shadow-lg overflow-hidden z-50 max-h-48 overflow-y-auto">
                        {DEMO_MODELS.map((model) => (
                          <button
                            key={model.id}
                            type="button"
                            onClick={() => {
                              handleDemoSelect({ target: { value: model.id } } as any);
                              setIsBottomDropdownOpen(false);
                            }}
                            className="w-full text-left px-3 py-2.5 text-[10px] font-mono text-[#E5E6DA] hover:bg-[#3B82F6] hover:text-white transition-colors border-b border-[#E5E6DA]/10 last:border-0"
                          >
                            {model.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <input
                      id="prompt-input"
                      type="text"
                      placeholder="Generate procedural model"
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      onKeyPress={(e) => {
                        if (e.key === "Enter") {
                          generateModel(prompt);
                        }
                      }}
                      className="flex-1 bg-transparent border-none outline-none text-[#1D1E15] placeholder-[#1D1E15]/40 text-[10px] font-mono px-3"
                    />
                    <button
                      type="button"
                      onClick={() => generateModel(prompt)}
                      disabled={!prompt.trim() || loading || isExporting}
                      className="px-4 py-2 bg-white border border-[#1D1E15] text-[#1D1E15] text-[10px] font-bold hover:bg-[#3B82F6] hover:text-white transition-colors flex-shrink-0 uppercase tracking-wide cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Generate
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Control Instructions */}
        {!showOnboarding && (
          <div className="absolute bottom-16 right-4 z-10 pointer-events-none">
            <div className="text-[9px] font-mono text-[#E5E6DA]/60 space-y-0.5 text-right">
              <div>Left Click + Drag: Rotate</div>
              <div>Right Click + Drag: Pan</div>
              <div>Scroll: Zoom In/Out</div>
              <div>⌘ + Click + Drag: Pan (Mac)</div>
            </div>
          </div>
        )}

        {/* Vehicle Stats Panel - Right Side */}
        {!showOnboarding && currentDemoModelId && DEMO_MODELS.find(m => m.id === currentDemoModelId)?.stats && (
          <div className="absolute top-20 right-4 w-56 bg-[#0a0a0a]/95 border border-[#E5E6DA]/20 backdrop-blur-md flex flex-col overflow-hidden transition-transform duration-300 shadow-xl z-20">
            <div className="px-4 py-3 border-b border-[#E5E6DA]/10">
              <div className="text-[9px] text-[#E5E6DA]/50 uppercase tracking-widest font-mono">Vehicle Specifications</div>
            </div>
            <div className="p-4 space-y-3">
              {(() => {
                const stats = DEMO_MODELS.find(m => m.id === currentDemoModelId)?.stats;
                if (!stats) return null;
                return (
                  <>
                    <div className="flex items-center gap-3">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
                      <div className="flex-1">
                        <div className="text-[8px] text-[#E5E6DA]/40 uppercase tracking-widest font-mono">Crew</div>
                        <div className="text-[11px] text-[#E5E6DA]/80 font-mono">{stats.crew}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2"><path d="M3 22h18" /><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18" /></svg>
                      <div className="flex-1">
                        <div className="text-[8px] text-[#E5E6DA]/40 uppercase tracking-widest font-mono">Fuel Capacity</div>
                        <div className="text-[11px] text-[#E5E6DA]/80 font-mono">{stats.fuelCapacity}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2"><line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
                      <div className="flex-1">
                        <div className="text-[8px] text-[#E5E6DA]/40 uppercase tracking-widest font-mono">Unit Cost</div>
                        <div className="text-[11px] text-[#E5E6DA]/80 font-mono">{stats.unitCost}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" /></svg>
                      <div className="flex-1">
                        <div className="text-[8px] text-[#E5E6DA]/40 uppercase tracking-widest font-mono">Maintenance</div>
                        <div className="text-[11px] text-[#E5E6DA]/80 font-mono">{stats.maintenanceCost}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2"><circle cx="12" cy="12" r="10" /><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" /></svg>
                      <div className="flex-1">
                        <div className="text-[8px] text-[#E5E6DA]/40 uppercase tracking-widest font-mono">Max Speed</div>
                        <div className="text-[11px] text-[#E5E6DA]/80 font-mono">{stats.maxSpeed}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2"><polygon points="3 11 22 2 13 21 11 13 3 11" /></svg>
                      <div className="flex-1">
                        <div className="text-[8px] text-[#E5E6DA]/40 uppercase tracking-widest font-mono">Range</div>
                        <div className="text-[11px] text-[#E5E6DA]/80 font-mono">{stats.range}</div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* Inspector Panel - Always Visible */}
        <div
          className="absolute top-20 left-4 bottom-20 w-64 bg-[#1D1E15]/90 border border-white/20 backdrop-blur-md flex flex-col overflow-hidden transition-transform duration-300 shadow-xl z-20 translate-x-0"
        >
          <div className="shrink-0 border-b border-white/10 pb-3 px-4 pt-4">
            {/* Component Dropdown */}
            <div className="mb-3">
              <label
                htmlFor="component-selector"
                className="text-[9px] text-white/50 uppercase tracking-wider mb-1 block"
              >
                Component Selector
              </label>
              <select
                id="component-selector"
                value={selectedObject ? (selectedObject as any).uuid : "overall"}
                onChange={(e) => {
                  if (e.target.value === "overall") {
                    clearIsolation();
                  } else {
                    // Find and select the component by UUID
                    sceneRef.current?.traverse((child) => {
                      if (child.uuid === e.target.value && (child as THREE.Mesh).isMesh) {
                        handleObjectClick(child);
                      }
                    });
                  }
                }}
                className="w-full pl-2 pr-8 py-1.5 bg-[#2a2b22] border border-white/20 text-[10px] font-mono text-white cursor-pointer hover:border-[#3B82F6] focus:outline-none focus:border-[#3B82F6] transition-colors"
              >
                <option value="overall">Overall Model View</option>
                {generatedObjectsRef.current.map((group) => {
                  const components: React.ReactElement[] = [];
                  group.traverse((child) => {
                    if ((child as THREE.Mesh).isMesh && (child as any).userData?.name) {
                      const mesh = child as THREE.Mesh;
                      components.push(
                        <option key={mesh.uuid} value={mesh.uuid}>
                          {(mesh as any).userData.name}
                        </option>
                      );
                    }
                  });
                  return components;
                })}
              </select>
            </div>

            <div className="flex items-start justify-between gap-2 mb-1.5">
              <h2 className="text-base font-bold text-white truncate font-sans flex-1">
                {inspectorData.name || "Component Inspector"}
              </h2>
              {showSplitSection && (
                <div className="flex items-center gap-1 bg-gradient-to-br from-[#3B82F6]/30 to-[#3B82F6]/20 border border-[#3B82F6] px-1.5 py-0.5 shrink-0 animate-pulse">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2.5">
                    <path d="M21 8v13H3V8" />
                    <path d="M1 3h22v5H1z" />
                    <path d="M10 12h4" />
                  </svg>
                  <span className="text-[8px] font-bold text-[#3B82F6] uppercase">Splittable</span>
                </div>
              )}
            </div>
            <span className="px-1.5 py-0.5 bg-[#3B82F6]/20 border border-[#3B82F6] text-[10px] text-[#3B82F6] font-mono uppercase">
              {inspectorData.type || "Select a component"}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 font-mono">
            {selectedObject ? (
              <>
                <div>
                  <h3 className="text-[10px] text-white/50 uppercase tracking-wider mb-1.5">
                    Description
                  </h3>
                  <p className="text-[10px] text-white/80 leading-relaxed break-words">
                    {inspectorData.description}
                  </p>

                  {/* Prominent AI Identification Section */}
                  <div className="mt-4 p-3 bg-gradient-to-br from-[#3B82F6]/20 to-[#3B82F6]/10 border-2 border-[#3B82F6]/30">
                    <div className="flex items-center gap-2 mb-2">
                      <div>
                        <h4 className="text-[10px] font-bold text-white uppercase tracking-wide">AI Analysis</h4>
                        <p className="text-[9px] text-white/60">Get detailed component intel</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={identifyPart}
                      disabled={isIdentifying}
                      aria-busy={isIdentifying}
                      className="mt-2 w-full px-4 py-3 bg-[#3B82F6] border-2 border-[#3B82F6] text-white text-[11px] font-bold hover:bg-transparent transition-all uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isIdentifying ? (
                        <>
                          <div
                            aria-hidden="true"
                            className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin"
                          />
                          ANALYZING...
                        </>
                      ) : (
                        <>
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            aria-hidden="true"
                          >
                            <circle cx="11" cy="11" r="8" />
                            <path d="m21 21-4.35-4.35" />
                            <path d="M11 8v6" />
                            <path d="M8 11h6" />
                          </svg>
                          IDENTIFY COMPONENT
                        </>
                      )}
                    </button>
                  </div>
                </div>
                {showSplitSection && (
                  <div className="mt-2 p-3 bg-white/5 border border-white/10">
                    <div className="text-[10px] text-white/70 mb-2 font-bold uppercase tracking-wider">
                      Actions
                    </div>
                    <button
                      type="button"
                      onClick={handleSplitMesh}
                      disabled={isExporting}
                      className="w-full px-4 py-3 bg-[#3B82F6] border-2 border-[#3B82F6] text-white text-[11px] font-bold flex items-center justify-center gap-2 mb-2 hover:bg-transparent transition-all uppercase tracking-wide cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-[#3B82F6]"
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        aria-hidden="true"
                      >
                        <path d="M21 8v13H3V8" />
                        <path d="M1 3h22v5H1z" />
                        <path d="M10 12h4" />
                      </svg>
                      Split Mesh
                    </button>
                    <p className="text-[10px] text-white/60 mb-2 leading-relaxed break-words">
                      Separates disconnected geometry into distinct parts.
                    </p>
                    {showExplodedControls && (
                      <div className="mt-2 pt-2 border-t border-white/10">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[10px] text-white font-bold uppercase">
                            Exploded View
                          </span>
                          <button
                            type="button"
                            aria-pressed={isExploded}
                            aria-label={`Turn exploded view ${isExploded ? "off" : "on"}`}
                            onClick={() => {
                              setIsExploded((exploded) => !exploded);
                            }}
                            className={`px-2 py-1 text-[10px] font-bold uppercase border transition-colors cursor-pointer ${isExploded
                              ? "bg-[#3B82F6] text-white border-[#3B82F6]"
                              : "bg-transparent text-white border-white/30 hover:bg-white/10"
                              }`}
                          >
                            {isExploded ? "On" : "Off"}
                          </button>
                        </div>
                        <div className="mt-1.5">
                          <label
                            htmlFor="explosion-distance"
                            className="text-[10px] text-white/60 block mb-1"
                          >
                            Distance: {explosionDistance.toFixed(1)}
                          </label>
                          <input
                            id="explosion-distance"
                            type="range"
                            min="0"
                            max="3"
                            step="0.1"
                            value={explosionDistance}
                            disabled={!isExploded}
                            aria-valuetext={`${explosionDistance.toFixed(1)} units`}
                            onChange={(e) =>
                              setExplosionDistance(parseFloat(e.target.value))
                            }
                            className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-white/5 p-2 border border-white/10">
                    <div className="text-[10px] text-white/50 mb-1 uppercase">
                      Geometry
                    </div>
                    <div className="text-white font-bold text-[10px]">
                      High Poly
                    </div>
                  </div>
                  <div className="bg-white/5 p-2 border border-white/10">
                    <div className="text-[10px] text-white/50 mb-1 uppercase">
                      Status
                    </div>
                    <div className="text-white font-bold text-[10px]">
                      Active
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-col items-center text-center px-6 py-4">
                  <div className="w-16 h-16 bg-[#3B82F6]/20 rounded-full flex items-center justify-center mb-3">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#3B82F6" strokeWidth="2">
                      <path d="M12 2L2 7l10 5 10-5-10-5z" />
                      <path d="M2 17l10 5 10-5" />
                      <path d="M2 12l10 5 10-5" />
                    </svg>
                  </div>
                  <h3 className="text-sm font-bold text-white mb-2 uppercase tracking-wide">
                    {currentDemoModelId ? DEMO_MODELS.find(m => m.id === currentDemoModelId)?.name : "Overall Model View"}
                  </h3>
                  <p className="text-[10px] text-white/60 leading-relaxed mb-4">
                    {currentDemoModelId
                      ? "Select a component from the dropdown above or click on the 3D model to inspect individual parts."
                      : "Load a model from the dropdown at the top to begin analysis."}
                  </p>
                </div>

                {/* Model Statistics */}
                {generatedObjectsRef.current.length > 0 && (
                  <div className="px-4">
                    <h4 className="text-[10px] font-bold text-white uppercase tracking-wider mb-2">Model Statistics</h4>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-white/5 p-2 border border-white/10">
                        <div className="text-[9px] text-white/50 mb-1 uppercase">Components</div>
                        <div className="text-white font-bold text-sm">
                          {(() => {
                            let count = 0;
                            generatedObjectsRef.current.forEach(group => {
                              group.traverse(child => {
                                if ((child as THREE.Mesh).isMesh) count++;
                              });
                            });
                            return count;
                          })()}
                        </div>
                      </div>
                      <div className="bg-white/5 p-2 border border-white/10">
                        <div className="text-[9px] text-white/50 mb-1 uppercase">View Mode</div>
                        <div className="text-white font-bold text-sm capitalize">{viewMode}</div>
                      </div>
                      <div className="bg-white/5 p-2 border border-white/10 rounded col-span-2">
                        <div className="text-[9px] text-white/50 mb-1 uppercase">Model Type</div>
                        <div className="text-white font-bold text-[10px]">
                          {currentDemoModelId ? DEMO_MODELS.find(m => m.id === currentDemoModelId)?.annotation.category : "No Model Loaded"}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Tooltip */}
        <div
          ref={tooltipRef}
          className="fixed z-50 px-3 py-2 bg-[#1D1E15] text-[#E5E6DA] border border-[#1D1E15] text-xs font-mono uppercase tracking-wide pointer-events-none opacity-0 transition-opacity duration-150 shadow-lg"
          style={{ top: 0, left: 0 }}
        />

        {/* Canvas Container */}
        <div
          ref={containerRef}
          role="region"
          aria-label="Interactive 3D model viewport"
          className="w-full h-full relative"
          onClick={handleClick}
          onMouseMove={handleMouseMove}
        />

        {/* Interaction Hint Popup */}
        {showInteractionHint && (
          <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-40 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="relative">
              {/* Hint Box */}
              <div className="bg-[#3B82F6] px-4 py-3 shadow-2xl max-w-[320px]">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 bg-[#1D1E15] rounded flex items-center justify-center shrink-0 mt-0.5">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                      <path d="M12 2L2 7l10 5 10-5-10-5z" />
                      <path d="M2 17l10 5 10-5" />
                      <path d="M2 12l10 5 10-5" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <p className="text-white text-xs font-bold uppercase tracking-wide mb-1">
                      Quick Tip
                    </p>
                    <p className="text-white/90 text-[10px] font-mono leading-relaxed">
                      Click on the model to open the inspector panel and explore its components
                    </p>
                  </div>
                </div>

                {/* Dismiss Button */}
                <button
                  type="button"
                  onClick={() => setShowInteractionHint(false)}
                  aria-label="Dismiss interaction tip"
                  className="absolute -top-2 -right-2 w-6 h-6 bg-[#1D1E15] text-white rounded-full flex items-center justify-center hover:bg-[#3B82F6] transition-colors cursor-pointer border-2 border-[#3B82F6]"
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        )}


        {/* Loader */}
        {loading && (
          <BlockyLoader onFinished={() => setAnimationFinished(true)} />
        )}

        {/* AI Inference Loader */}
        <AnimatePresence>
          {showInferenceLoader && (
            <AIInferenceLoader
              objectName={(selectedObject as any)?.userData?.name || "Selected Object"}
              shouldClose={inferenceLoaderReady}
              onFinished={handleInferenceLoaderFinished}
              scene={sceneRef.current}
              camera={cameraRef.current}
              renderer={rendererRef.current}
              composer={composerRef.current}
              allObjects={generatedObjectsRef.current}
              controls={controlsRef.current}
              vehicleStats={currentDemoModelId ? DEMO_MODELS.find(m => m.id === currentDemoModelId)?.stats : null}
            />
          )}
        </AnimatePresence>

        {/* AI Annotated Image */}
        {showAnnotatedModal && annotatedImage && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="annotated-image-title"
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setShowAnnotatedModal(false);
                setAiIdentifyActive(false);
              }
            }}
          >
            <div className="relative flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden border border-[#3B82F6]/60 bg-[#0a0a0a] shadow-[0_0_40px_rgba(59,130,246,0.25)]">
              <div className="flex items-center justify-between gap-4 border-b border-white/10 px-5 py-4">
                <div className="min-w-0">
                  <div className="mb-1 text-[9px] font-mono uppercase tracking-widest text-[#3B82F6]">
                    AI Annotated Analysis
                  </div>
                  <h2
                    id="annotated-image-title"
                    className="truncate text-sm font-bold uppercase tracking-wide text-white"
                  >
                    {inspectorData.name || "Selected Component"}
                  </h2>
                </div>
                <button
                  ref={annotatedModalCloseRef}
                  type="button"
                  aria-label="Close annotated analysis"
                  onClick={() => {
                    setShowAnnotatedModal(false);
                    setAiIdentifyActive(false);
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center border border-white/20 bg-[#1D1E15] text-white transition-colors hover:border-[#3B82F6] hover:bg-[#3B82F6]"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    aria-hidden="true"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto bg-black p-4">
                {/* Data URLs and generated asset URLs are intentionally rendered directly. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={annotatedImage}
                  alt={`AI annotated analysis of ${
                    inspectorData.name || "the selected component"
                  }`}
                  className="mx-auto max-h-[75vh] max-w-full object-contain"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
