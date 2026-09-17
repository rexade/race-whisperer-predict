
import React from 'react';

interface AnalyzerLayoutProps {
  children: React.ReactNode;
}

const AnalyzerLayout: React.FC<AnalyzerLayoutProps> = ({ children }) => {
  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-6xl mx-auto space-y-6 px-3 py-5 sm:px-6 sm:py-6">
        {children}
      </div>
    </div>
  );
};

export default AnalyzerLayout;
