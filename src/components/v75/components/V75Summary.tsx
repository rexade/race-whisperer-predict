import { CheckCircle2, AlertTriangle } from 'lucide-react';
import type { V75RaceResult } from '../types/raceResultTypes';
import { GAME_TYPE_LABELS, type GameType } from '@/config/game';
import { sortByPrediction } from '../utils/raceRanking';

interface V75SummaryProps {
  races: V75RaceResult[];
  analysisDate: string;
  gameType: GameType;
}

export default function V75Summary({ races, analysisDate, gameType }: V75SummaryProps) {
  const analyzed = races.reduce((sum, race) => sum + sortByPrediction(race.horses).length, 0);
  const total = races.reduce((sum, race) => sum + race.horses.length, 0);
  const successful = races.filter(r => r.analysisComplete).length;
  const complete = successful === races.length && analyzed === total;
  const Status = complete ? CheckCircle2 : AlertTriangle;
  const tracks = [...new Set(races.map(r => r.track).filter(Boolean))].join(' / ');
  return (
    <section aria-label="Analyssammanfattning" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border pb-4">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">{GAME_TYPE_LABELS[gameType]} <span className="font-normal text-muted-foreground">{tracks}</span></h2>
        <p className="num text-xs text-muted-foreground mt-1">{analysisDate}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <span className="num">{successful}/{races.length} lopp</span>
        <span className="num">{analyzed}/{total} hästar</span>
        <span className={`inline-flex items-center gap-1.5 ${complete ? 'text-success' : 'text-warning'}`}>
          <Status className="h-3.5 w-3.5" aria-hidden="true" />{complete ? 'Analys klar' : 'Ofullständig analys'}
        </span>
      </div>
    </section>
  );
}
