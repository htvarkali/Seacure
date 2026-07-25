# Seacure Application

This directory contains the Seacure web application created for CSI Hacks.

Seacure combines an interactive 3D equipment viewer with a Canadian Arctic patrol simulation. The experience is designed to help users understand complex assets, component relationships, and mission context from a single browser interface.

For the full project overview, see the [repository README](../README.md).

## Core Experiences

### Equipment Dashboard

Visit `/dashboard` to:

- Browse the built-in aircraft, naval, UAV, and vehicle catalogue
- Rotate and inspect models in 3D
- Isolate or explode model components
- Switch rendering modes
- Review equipment specifications
- Run AI-assisted component analysis when credentials are configured

### Arctic Simulation

Visit `/simulation` to:

- Explore a globe focused on the Canadian Arctic
- Follow Northwest Passage patrol routes
- Monitor mission events and environmental conditions
- Adjust playback speed
- Review operational locations and status indicators

## Local Development

### Requirements

- Node.js 22.13 or newer
- npm

### Install and Run

```bash
npm install
npm run dev
```

Use the local URL printed in the terminal.

### Production Build

```bash
npm run build
npm start
```

## Configuration

Create `.env.local` in this directory for live integrations:

```env
OPENROUTER_API_KEY=your_openrouter_key
SKETCHFAB_API_KEY=your_sketchfab_key

# Optional
OPENROUTER_MODEL=google/gemini-2.0-flash-exp:free
NEXT_PUBLIC_PRODUCTION_DEMO=true
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Do not commit secrets.

## Project Structure

```text
main/
├── public/
│   ├── models/                 # Optimized demonstration models
│   ├── seacure.mp4             # Landing-page motion asset
│   └── og.png                  # Social preview
├── src/
│   ├── app/
│   │   ├── dashboard/
│   │   ├── simulation/
│   │   └── api/
│   ├── components/
│   └── lib/
├── worker/                     # Cloudflare worker entry point
├── .openai/hosting.json        # Sites project configuration
├── vite.config.ts
└── package.json
```

## CSI Hacks Focus

The application was built for CSI Hacks around three connected goals:

- Make detailed equipment information easier to explore
- Present Canadian Arctic activity in an intuitive 3D environment
- Demonstrate how AI can support analysis and training workflows
