import React from 'react';

interface BrandLogoProps {
  variant?: 'sidebar' | 'auth' | 'inline';
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ variant = 'sidebar', className = '' }) => {
  if (variant === 'inline') {
    return (
      <span className={`inline-flex items-baseline select-none whitespace-nowrap ${className}`}>
        <span className="font-brand-logo text-[20px] leading-none tracking-[-0.01em]">
          Aeriod
        </span>
      </span>
    );
  }

  const isDarkBg = variant === 'sidebar';

  return (
    <div className={`flex flex-col items-center text-center select-none ${className}`}>
      <span
        className={`font-brand-logo leading-[0.95] tracking-[-0.01em] ${
          isDarkBg ? 'text-[30px] text-[#f2f0ec]' : 'text-[38px] text-[#0a0908]'
        }`}
      >
        Aeriod
      </span>
    </div>
  );
};
