import React from 'react';

interface BrandLogoProps {
  variant?: 'sidebar' | 'auth' | 'inline';
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ variant = 'sidebar', className = '' }) => {
  if (variant === 'inline') {
    return (
      <span className={`inline-flex items-baseline gap-2 select-none ${className}`}>
        <span className="font-brand-logo text-[21px] leading-none tracking-[-0.01em]">
          ClashGuard
        </span>
      </span>
    );
  }

  const isDarkBg = variant === 'sidebar';

  return (
    <div className={`flex flex-col items-center text-center select-none ${className}`}>
      <span
        className={`font-brand-logo leading-[0.95] tracking-[-0.01em] ${
          isDarkBg ? 'text-[29px] text-[#f2f0ec]' : 'text-[36px] text-[#0a0908]'
        }`}
      >
        ClashGuard
      </span>
      <div
        className={`mt-2 flex flex-col items-center gap-0.5 text-[9.5px] font-semibold uppercase tracking-[0.28em] ${
          isDarkBg ? 'text-white/65' : 'text-[#0a0908]/60'
        }`}
      >
        <span>MEP COORDINATION</span>
      </div>
    </div>
  );
};
