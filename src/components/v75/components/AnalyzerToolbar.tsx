import { useState } from 'react';
import { ChevronDown, Download, Loader2, Play, Settings2, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import ThemeToggle from '@/components/ThemeToggle';
import V75DatePicker from '../V75DatePicker';
import GamePicker from '../GamePicker';
import { GAME_TYPE_LABELS } from '@/config/game';
import type { DayGame } from '@/services/v75CalendarApi';

interface Props {
  date?: Date;
  selectedGame?: DayGame;
  games: DayGame[];
  loadingGames: boolean;
  fetching: boolean;
  analyzing: boolean;
  ready: boolean;
  hasResults: boolean;
  exporting?: boolean;
  onDateChange: (date?: Date) => void;
  onGameChange: (game: DayGame) => void;
  onAnalyze: () => void;
  onSettings: () => void;
  onExport: () => void;
}

export default function AnalyzerToolbar(props: Props) {
  const [open, setOpen] = useState(false);
  const label = props.selectedGame ? `${GAME_TYPE_LABELS[props.selectedGame.gameType]} · ${props.selectedGame.track}` : 'Välj spel';
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background" aria-label="Analysverktyg">
      <div className="mx-auto max-w-6xl px-3 sm:px-6">
        <div className="flex h-14 items-center justify-between gap-3">
          <h1 className="min-w-0 truncate text-lg font-semibold">TrotAnalyzer</h1>
          <div className="flex shrink-0 items-center gap-1">
            {props.hasResults && <Button variant="ghost" size="icon" className="h-10 w-10" aria-label="Exportera till Excel" title="Exportera till Excel" disabled={props.exporting || props.analyzing} aria-busy={props.exporting} onClick={props.onExport}>
              {props.exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            </Button>}
            <Button variant="ghost" size="icon" className="h-10 w-10" aria-label="Modellinställningar" title="Modellinställningar" onClick={props.onSettings}><Settings2 className="h-4 w-4" /></Button>
            <ThemeToggle />
          </div>
        </div>
        <div className="grid h-[60px] grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 pt-1">
          <V75DatePicker selectedDate={props.date} onDateSelect={props.onDateChange} />
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" className="min-w-0 h-11 justify-start gap-2 px-2.5 sm:px-3" disabled={!props.date} aria-label="Välj spel" title={label}>
                <Trophy className="hidden sm:block h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{label}</span><ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} className="w-[min(24rem,calc(100vw-24px))] p-2 max-h-[70dvh] overflow-y-auto" aria-label="Dagens spel">
              <GamePicker games={props.games} selectedGameId={props.selectedGame?.gameId} loading={props.loadingGames}
                onSelect={game => { props.onGameChange(game); setOpen(false); }} />
            </PopoverContent>
          </Popover>
          <Button className="h-11 w-11 p-0 sm:w-auto sm:px-5 gap-2" onClick={props.onAnalyze} disabled={props.analyzing || !props.ready}
            aria-label={props.analyzing ? 'Analyserar' : 'Analysera omgången'} title={!props.selectedGame ? 'Välj en omgång först' : 'Analysera omgången'}>
            {props.analyzing || props.fetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            <span className="hidden sm:inline">{props.analyzing ? 'Analyserar' : 'Analysera'}</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
