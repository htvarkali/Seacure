# Seacure

**AI-powered 3D defence intelligence and Canadian Arctic maritime awareness, built for CSI Hacks.**

Seacure turns complex equipment models and Arctic patrol data into an interactive operational picture. Teams can inspect military and maritime assets in 3D, identify components, review technical context, and explore simulated activity across the Northwest Passage.

## The CSI Hacks Challenge

Canada's Arctic is vast, strategically important, and difficult to monitor. Operators often need to combine equipment knowledge, geographic context, and changing mission data under time pressure.

For CSI Hacks, we built Seacure around one question:

> How can an interactive 3D system make defence equipment analysis and Arctic situational awareness faster to understand?

Seacure brings those workflows together in one browser-based platform.

## What Seacure Does

### 3D Equipment Intelligence

- Explore aircraft, naval vessels, ground vehicles, and unmanned systems
- Switch between holographic and solid rendering modes
- Isolate individual components and inspect model structure
- Explode assemblies to understand how parts relate
- Generate AI-assisted component descriptions and tactical context
- Export model and analysis data for further use

### Arctic Patrol Simulation

- View a 3D globe centred on the Canadian Arctic
- Follow Northwest Passage routes and mission activity
- Monitor bases, ports, radar stations, and strategic locations
- Replay a scripted patrol timeline at multiple speeds
- Track weather, events, mission status, and threat indicators

### Built-In Demonstration Library

Seacure includes ten ready-to-use equipment models:

| Asset | Category |
| --- | --- |
| Tactical UAV Drone | Reconnaissance UAV |
| A-10 Thunderbolt II | Close-air-support aircraft |
| F/A-18F Super Hornet | Carrier-based multirole fighter |
| F-35 Lightning II | Stealth multirole fighter |
| F-15E Strike Eagle | Strike fighter |
| MQ-9 Reaper | Unmanned combat aircraft |
| SH-60B Seahawk | Naval helicopter |
| T-90 | Main battle tank |
| Arleigh Burke-class Destroyer | Guided-missile destroyer |
| M1025 HMMWV | Light tactical vehicle |

## Technology

- Next.js-compatible App Router powered by Vinext
- React 19 and TypeScript
- Three.js for interactive 3D rendering
- Framer Motion and GSAP for interface animation
- Tailwind CSS for styling
- OpenRouter for AI-assisted analysis
- Sketchfab APIs for model discovery and downloads
- Cloudflare-compatible deployment through Sites

## Run Locally

### Requirements

- Node.js 22.13 or newer
- npm

### Setup

```bash
git clone https://github.com/htvarkali/Seacure.git
cd Seacure/main
npm install
npm run dev
```

Open the local URL printed by the development server.

## Environment Variables

Create `main/.env.local` when using the live integrations:

```env
OPENROUTER_API_KEY=your_openrouter_key
SKETCHFAB_API_KEY=your_sketchfab_key

# Optional
OPENROUTER_MODEL=google/gemini-2.5-flash
OPENROUTER_IMAGE_MODEL=google/gemini-2.5-flash-image
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_PRODUCTION_DEMO=true
```

The landing page, 3D model catalogue, Arctic simulation, Sketchfab search, and
model details can run without external keys. Live AI analysis requires
`OPENROUTER_API_KEY` and `NEXT_PUBLIC_PRODUCTION_DEMO=false`; Sketchfab
download archives require `SKETCHFAB_API_KEY`.

## Commands

Run these from the `main` directory:

```bash
npm run dev
npm run build
npm start
npm run lint
npm run test:api
```

## Application Routes

| Route | Purpose |
| --- | --- |
| `/` | Seacure landing page |
| `/dashboard` | Interactive equipment viewer |
| `/simulation` | Canadian Arctic patrol simulation |
| `/api/ai-explain` | AI-assisted component analysis |
| `/api/search` | Sketchfab model search |
| `/api/model` | Model retrieval |
| `/api/download` | Downloadable model assets |
| `/api/health` | Backend liveness check |

## Repository Layout

```text
Seacure/
├── README.md
└── main/
    ├── public/
    │   ├── models/
    │   └── og.png
    ├── src/
    │   ├── app/
    │   ├── components/
    │   └── lib/
    ├── worker/
    ├── vite.config.ts
    └── package.json
```

## CSI Hacks

Seacure was designed and built for CSI Hacks as an original exploration of AI-assisted defence visualization, equipment training, and Canadian Arctic awareness.
