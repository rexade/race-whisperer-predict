
import { useEffect, useRef, useState } from 'react';

export interface V75ProgressState {
  loading: boolean;
  progress: number;
  currentTask: string;
  error: string;
}

export const useV75Progress = () => {
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTask, setCurrentTask] = useState("");
  const [error, setError] = useState("");
  const finishTimer = useRef<ReturnType<typeof setTimeout>>();
  const cancelFinish = () => {
    clearTimeout(finishTimer.current);
    finishTimer.current = undefined;
  };
  useEffect(() => () => clearTimeout(finishTimer.current), []);

  const startProgress = () => {
    cancelFinish();
    setLoading(true);
    setError("");
    setProgress(0);
    setCurrentTask("");
  };

  const updateProgress = (newProgress: number, task: string) => {
    setProgress(newProgress);
    setCurrentTask(task);
  };

  const setErrorState = (errorMessage: string) => {
    cancelFinish();
    setError(errorMessage);
    setLoading(false);
    setCurrentTask("");
  };

  const finishProgress = (delay: number = 1000) => {
    cancelFinish();
    setProgress(100);
    setCurrentTask("Analys klar");
    finishTimer.current = setTimeout(() => setLoading(false), delay);
  };

  const resetProgress = () => {
    cancelFinish();
    setLoading(false);
    setProgress(0);
    setCurrentTask("");
    setError("");
  };

  return {
    loading,
    progress,
    currentTask,
    error,
    startProgress,
    updateProgress,
    setErrorState,
    finishProgress,
    resetProgress
  };
};
