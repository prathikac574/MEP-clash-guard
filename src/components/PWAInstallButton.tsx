import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'solid' | 'subtle' | 'dark';
  label?: string;
  showGuideWhenUnavailable?: boolean;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'subtle',
  label = 'Install App',
  showGuideWhenUnavailable = false,
  className = '',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const shouldRender = isInstallable || isIOS || showGuideWhenUnavailable;
  if (!shouldRender) {
    return null;
  }

  const baseClass =
    variant === 'solid'
      ? 'bg-[#0a0908] hover:bg-black text-white border border-black/15'
      : variant === 'dark'
        ? 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
        : 'bg-white/75 hover:bg-white text-[#0d0c0b] border border-black/15';

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d0c0b] ${baseClass} ${className}`}
      >
        <Download className="w-3.5 h-3.5" />
        {isIOS && !isInstallable ? 'Install on iOS' : label}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#f2f0ec] border border-black/10 p-6 shadow-xl text-[#0d0c0b] space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3 id="install-guide-title" className="text-base font-semibold tracking-tight">
                Install Aeriod
              </h3>
              <button
                type="button"
                aria-label="Close install guide"
                onClick={() => setShowGuide(false)}
                className="p-1 rounded-lg hover:bg-black/5 text-[#0d0c0b]/70 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {isIOS ? (
              <p className="text-sm text-[#0d0c0b]/75 leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari.<br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.<br />
                3. Tap <strong>Add</strong> to launch Aeriod as an app.
              </p>
            ) : (
              <p className="text-sm text-[#0d0c0b]/75 leading-relaxed">
                Open this website in Chrome, Edge, or Safari and select <strong>Install app</strong> from your browser address bar or menu to launch Aeriod in its own window.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-full bg-[#0a0908] hover:bg-black text-white text-xs font-medium transition cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
