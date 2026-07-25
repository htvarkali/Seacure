import React, { useEffect, useRef, useState } from 'react';
import { DEMO_MODELS } from '@/lib/demo-config';

interface OnboardingOverlayProps {
  isDemoMode: boolean;
  onSelectDemo: (id: string) => void;
}

export default function OnboardingOverlay({
  isDemoMode,
  onSelectDemo,
}: OnboardingOverlayProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstModelButtonRef = useRef<HTMLButtonElement>(null);
  const [selectedDemo, setSelectedDemo] = useState("");

  const handleDemoSelect = (id: string, name: string) => {
    setSelectedDemo(name);
    if (id) {
      onSelectDemo(id);
    }
  };

  useEffect(() => {
    firstModelButtonRef.current?.focus();
  }, []);

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !dialogRef.current) return;

    const focusableElements = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      )
    );

    if (focusableElements.length === 0) {
      event.preventDefault();
      return;
    }

    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];

    if (event.shiftKey && document.activeElement === firstElement) {
      event.preventDefault();
      lastElement.focus();
    } else if (!event.shiftKey && document.activeElement === lastElement) {
      event.preventDefault();
      firstElement.focus();
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-selection-heading"
      onKeyDown={handleDialogKeyDown}
      className="absolute inset-0 z-50 overflow-y-auto overscroll-contain bg-black/95 backdrop-blur-sm animate-in fade-in duration-500"
      style={{
        backgroundImage: 'radial-gradient(circle, rgba(255, 255, 255, 0.15) 1px, transparent 1px)',
        backgroundSize: '30px 30px'
      }}
    >
      {/* Status Bar */}
      <div className="sticky top-0 z-10 w-full border-b border-[#E5E6DA]/20 bg-[#0a0a0a] px-4 sm:px-6 py-2 flex flex-wrap items-center gap-x-6 gap-y-1 text-[10px] font-mono uppercase tracking-wider text-[#E5E6DA]/80">
        <span>SYSTEM STATUS: <span className="text-[#00ff00]">READY</span></span>
        <span>MODEL: <span className="text-[#E5E6DA]/60">NOT LOADED</span></span>
        <span>MODE: <span className="text-[#E5E6DA]/60">INSPECTION</span></span>
      </div>

      <div className="flex min-h-[calc(100vh_-_33px)] flex-col items-center justify-start p-4 py-6 sm:p-8">
        {/* Center Content */}
        <div className="w-full max-w-5xl space-y-8">
          {/* Demo Mode: Holographic Cards Grid */}
          {isDemoMode ? (
            <div className="space-y-6">
              <div className="text-center">
                <h2
                  id="model-selection-heading"
                  className="text-[11px] font-mono uppercase text-[#E5E6DA]/60 tracking-widest"
                >
                  SELECT PLATFORM
                </h2>
              </div>

              {/* Cards Grid - 3 columns */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {DEMO_MODELS.map((m, index) => (
                  <button
                    key={m.id}
                    ref={index === 0 ? firstModelButtonRef : undefined}
                    onClick={() => handleDemoSelect(m.id, m.name)}
                    className={`text-left p-4 sm:p-6 rounded-xl backdrop-blur-md transition-all duration-300 border min-h-32 sm:h-40 flex flex-col justify-between focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B82F6] ${
                      selectedDemo === m.name
                        ? "bg-white/15 border-[#3B82F6]/60 shadow-[0_0_30px_rgba(59,130,246,0.4)]"
                        : "bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20 hover:scale-[1.02]"
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div className="space-y-2">
                        <div className="text-[14px] font-mono uppercase tracking-wide text-[#E5E6DA] font-medium">
                          {m.name}
                        </div>
                        <div className="text-[10px] font-mono text-[#E5E6DA]/40 uppercase">
                          Military Platform
                        </div>
                      </div>
                      <div className={`w-3 h-3 rounded-full ${
                        selectedDemo === m.name ? "bg-[#00ff00] shadow-[0_0_10px_#00ff00]" : "bg-[#E5E6DA]/30"
                      }`}></div>
                    </div>
                    {/* Holographic line effect */}
                    <div className="h-px w-full bg-gradient-to-r from-transparent via-[#3B82F6]/40 to-transparent"></div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Normal Mode: Model Selection */
            <div className="space-y-6 max-w-md mx-auto">
              <div className="space-y-3">
                <h2
                  id="model-selection-heading"
                  className="text-[11px] font-mono uppercase text-[#E5E6DA]/60 tracking-widest text-center"
                >
                  SELECT VEHICLE MODEL
                </h2>
                <div className="flex flex-col">
                  {DEMO_MODELS.map((m, index) => (
                    <button
                      key={m.id}
                      ref={index === 0 ? firstModelButtonRef : undefined}
                      onClick={() => handleDemoSelect(m.id, m.name)}
                      className={`w-full bg-white/5 border border-white/10 text-[#E5E6DA] text-[12px] font-mono p-4 uppercase tracking-wide hover:bg-[#3B82F6]/30 hover:border-[#3B82F6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B82F6] transition-colors cursor-pointer text-left ${index > 0 ? '-mt-px' : ''}`}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
