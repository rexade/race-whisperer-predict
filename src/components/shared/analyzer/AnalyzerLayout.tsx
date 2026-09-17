
import React from 'react';

interface AnalyzerLayoutProps {
  children: React.ReactNode;
}

const AnalyzerLayout: React.FC<AnalyzerLayoutProps> = ({ children }) => {
  // App already fills the screen. Repeating min-h-screen here, under a 117 px
  // sticky header, made every page 117 px taller than the viewport and put a
  // scrollbar on views that have nothing to scroll.
  return (
    <div className="max-w-6xl mx-auto space-y-6 px-3 py-5 sm:px-6 sm:py-6">
      {children}
    </div>
  );
};

export default AnalyzerLayout;
