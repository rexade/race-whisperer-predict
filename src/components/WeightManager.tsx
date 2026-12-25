import React, { useState } from 'react';
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RotateCcw, ChevronDown, Save, Upload, Download, FolderOpen } from "lucide-react";
import { NormalizationWeights, PostPositionCurves, getDefaultPostPositionCurves } from '../services/modernKm/index';
import { FACTORY_WEIGHTS } from '../services/modernKm/fieldModel';
import { WEIGHT_PRESETS, type WeightPreset } from '../services/modernKm/presetWeights';
import {
  loadBrowserDefaultWeights,
  NORMALIZATION_WEIGHT_MAX,
  parseNormalizationWeights,
  saveBrowserDefaultWeights,
} from '../services/modernKm/weightConfig';
import { applyPresetModel } from '../utils/weightPresetModel';
import { useToast } from "@/hooks/use-toast";

interface WeightManagerProps {
  weights: NormalizationWeights;
  onWeightsChange: (weights: NormalizationWeights) => void;
  postPositionCurves?: PostPositionCurves;
  /**
   * Applies a preset's (or an imported config's) post-position curves. Weights
   * and curves are two halves of one model — see `applyPresetModel`. Required,
   * not optional: dropping it is how the preset -> curves path was lost, and a
   * required prop makes the same mistake a type error.
   */
  onPostPositionCurvesChange: (curves: PostPositionCurves) => void;
}

const WeightManager: React.FC<WeightManagerProps> = ({
  weights,
  onWeightsChange,
  postPositionCurves = getDefaultPostPositionCurves(),
  onPostPositionCurvesChange,
}) => {
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const { toast } = useToast();
  const selectedPresetDetails = WEIGHT_PRESETS.find(preset =>
    Object.entries(weights).every(([key, value]) => value === preset.weights[key as keyof NormalizationWeights])
    && Object.entries(preset.weights).every(([key, value]) => value === weights[key as keyof NormalizationWeights])
    && (!preset.postPositionCurves || JSON.stringify(preset.postPositionCurves) === JSON.stringify(postPositionCurves)));
  const isExperimentalPreset = selectedPresetDetails?.name.toLowerCase().includes('experimental') ?? false;

  const handleWeightChange = (factor: keyof NormalizationWeights, value: number[]) => {
    const newWeights = {
      ...weights,
      [factor]: value[0]
    };
    onWeightsChange(newWeights);
  };

  const handleDirectWeightChange = (factor: keyof NormalizationWeights, value: string) => {
    const numValue = parseFloat(value);
    if (!isNaN(numValue) && numValue >= 0 && numValue <= NORMALIZATION_WEIGHT_MAX) {
      const newWeights = {
        ...weights,
        [factor]: numValue
      };
      onWeightsChange(newWeights);
    }
  };

  const resetToDefaults = () => {
    onWeightsChange({ ...FACTORY_WEIGHTS });
  };

  const saveAsDefault = () => {
    // Selecting a preset already persists; this is the manual confirmation for
    // hand-tuned weights. The quota eviction lives in saveBrowserDefaultWeights
    // so both paths behave identically.
    if (saveBrowserDefaultWeights(weights)) {
      toast({
        title: "Vikterna har sparats",
        description: "Aktuella vikter används nu som standard.",
      });
    } else {
      toast({
        title: "Vikterna kunde inte sparas",
        description: "Webbläsarens lagringsutrymme är fullt.",
        variant: "destructive",
      });
    }
  };

  const loadCustomDefaults = () => {
    try {
      const customDefaults = loadBrowserDefaultWeights();
      if (customDefaults) {
        onWeightsChange(customDefaults);
        toast({
          title: "Sparade vikter har hämtats",
          description: "Din sparade viktkonfiguration är aktiv.",
        });
      } else {
        toast({
          title: "Inga sparade vikter",
          description: "Det finns ingen sparad viktkonfiguration i webbläsaren.",
          variant: "destructive",
        });
      }
    } catch (error) {
      toast({
        title: "Vikterna kunde inte hämtas",
        description: "Den sparade viktkonfigurationen gick inte att läsa.",
        variant: "destructive",
      });
    }
  };

  const exportWeights = () => {
    try {
      const dataStr = JSON.stringify({
        weights,
        postPositionCurves,
      }, null, 2);
      const dataBlob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(dataBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'v75-model-config.json';
      link.click();
      URL.revokeObjectURL(url);
      
      toast({
        title: "Modellen har exporterats",
        description: "Filen innehåller vikter och startspårskurvor.",
      });
    } catch (error) {
      toast({
        title: "Exporten misslyckades",
        description: "Modellkonfigurationen kunde inte exporteras.",
        variant: "destructive",
      });
    }
  };

  const importWeights = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (e) => {
          try {
            const imported = JSON.parse(e.target?.result as string);
            const parsedWeights = parseNormalizationWeights(imported.weights ?? imported);
            if (!parsedWeights) throw new Error('Invalid weights');

            // `exportWeights` writes both halves of the model, so import has to
            // read both back or a round trip silently returns flat curves.
            const curves = imported.postPositionCurves;
            const hasCurves = !!curves
              && typeof curves.auto === 'object' && curves.auto !== null
              && typeof curves.volte === 'object' && curves.volte !== null;

            onWeightsChange(parsedWeights);
            if (hasCurves) onPostPositionCurvesChange(curves as PostPositionCurves);
            toast({
              title: "Modellen har importerats",
              description: !imported.weights
                ? "Vikter från ett äldre filformat har importerats."
                : hasCurves
                  ? "Vikter och startspårskurvor har importerats."
                  : "Vikterna har importerats. Filen innehöll inga startspårskurvor.",
            });
          } catch (error) {
            toast({
              title: "Importen misslyckades",
              description: "Filen innehåller ingen giltig viktkonfiguration.",
              variant: "destructive",
            });
          }
        };
        reader.readAsText(file);
      }
    };
    input.click();
  };

  const applyPreset = (preset: WeightPreset) => {
    // Both halves of the model, together. Seven presets were fitted against
    // curves that differ from the flat defaults, so applying the weights alone
    // runs a configuration that was never measured.
    const model = applyPresetModel(preset, {
      applyWeights: onWeightsChange,
      applyPostPositionCurves: onPostPositionCurvesChange,
    });
    // Selecting a preset IS choosing a default. Without this the choice is lost
    // on reload — which is why re-picking V42 every session was part of the
    // routine on a deployment with no backend to persist to.
    saveBrowserDefaultWeights(model.weights);
  };

  const toggleCategory = (category: string) => {
    setExpandedCategories(prev => ({
      ...prev,
      [category]: !prev[category]
    }));
  };

  const weightCategories = [
    {
      id: 'equipment',
      title: 'Utrustning och startspår',
      description: 'Hardware and starting position factors',
      factors: [
        { 
          key: 'postPosition' as keyof NormalizationWeights, 
          label: 'Startspår',
          description: 'Impact of starting position',
          typicalRange: '0.0 to +1.0s per position',
          baseEffect: 'Auto: +0.5s per pos after 5th, Volte: +1.0s per pos after 8th'
        },
        { 
          key: 'shoeType' as keyof NormalizationWeights, 
          label: 'Skor',
          description: 'Barefoot vs shod advantages',
          typicalRange: '-0.5s to +0.3s',
          baseEffect: 'Barefoot typically -0.3s advantage'
        },
        { 
          key: 'sulkyType' as keyof NormalizationWeights, 
          label: 'Vagn',
          description: 'American vs Volvo sulky impact',
          typicalRange: '-0.2s to +0.2s',
          baseEffect: 'American typically -0.1s advantage'
        },
        {
          key: 'shoeChange' as keyof NormalizationWeights,
          label: 'Skobyte',
          description: 'Intent signal when shoe configuration changes',
          typicalRange: '-0.3s to +0.2s',
          baseEffect: 'Switching to barefoot can indicate a faster setup',
          isNew: true
        },
      ]
    },
    {
      id: 'performance',
      title: 'Form och prestation',
      description: 'Horse performance and consistency indicators',
      factors: [
        {
          key: 'form' as keyof NormalizationWeights,
          label: 'Aktuell form',
          description: 'Recent race finish positions (last 8 races, recency-weighted)',
          typicalRange: '-0.05s to +0.03s',
          baseEffect: 'Win/place → faster; poor finishes → slower'
        },
        { 
          key: 'startPoints' as keyof NormalizationWeights, 
          label: 'Startpoäng',
          description: 'Horse form based on start points',
          typicalRange: '-0.5s to +0.5s',
          baseEffect: 'Higher points = faster horse',
          isNew: true
        },
        { 
          key: 'placePercentage' as keyof NormalizationWeights, 
          label: 'Platsprocent',
          description: 'Horse consistency in placing',
          typicalRange: '-0.3s to +0.3s',
          baseEffect: 'Higher % = more consistent',
          isNew: true
        },
        { 
          key: 'horseWinPercentage' as keyof NormalizationWeights, 
          label: 'Vinstprocent',
          description: 'Horse quality and ability',
          typicalRange: '-0.4s to +0.4s',
          baseEffect: 'Higher % = better horse',
          isNew: true
        },
        {
          key: 'earningsPerStart' as keyof NormalizationWeights,
          label: 'Intjäning per start',
          description: 'Horse earning power and class',
          typicalRange: '-0.3s to +0.3s',
          baseEffect: 'Higher earnings = higher class',
          isNew: true
        },
        {
          key: 'gallopRisk' as keyof NormalizationWeights,
          label: 'Galopprisk',
          description: 'Penalty for horses that frequently break gait (gallop) in races',
          typicalRange: '0s to +0.5s',
          baseEffect: '15% gallop rate ≈ +0.19s penalty',
          isNew: true
        },
        {
          key: 'layoffPenalty' as keyof NormalizationWeights,
          label: 'Tävlingsuppehåll',
          description: 'Penalty for horses returning after 21+ days since last race',
          typicalRange: '0s to +0.35s',
          baseEffect: '51 days off ≈ +0.21s, 90+ days ≈ +0.33s',
          isNew: true
        },
        {
          key: 'ageFactor' as keyof NormalizationWeights,
          label: 'Ålder',
          description: 'Penalty for horses outside peak age (5–7 years). Young and old horses adjusted.',
          typicalRange: '0s to +0.16s',
          baseEffect: '3yo +0.16s, 4yo +0.08s, 5–7yo 0s, 8yo +0.05s',
          isNew: true
        },
        {
          key: 'genderAdjustment' as keyof NormalizationWeights,
          label: 'Kön (sto)',
          description: 'Modest time penalty for mares in mixed-gender fields',
          typicalRange: '0s to +0.08s',
          baseEffect: 'Mares +0.08s before weight, geldings/stallions 0s',
          isNew: true
        },
        {
          key: 'consistencyFactor' as keyof NormalizationWeights,
          label: 'Jämnhet',
          description: 'Penalty for boom-or-bust horses with high variance in finish positions',
          typicalRange: '0s to +0.15s',
          baseEffect: 'stdDev 3+ finish positions ≈ +0.11s penalty',
          isNew: true
        }
      ]
    },
    {
      id: 'driver',
      title: 'Kusk och bana',
      description: 'Driver skill and track familiarity factors',
      factors: [
        { 
          key: 'driverPerformance' as keyof NormalizationWeights, 
          label: 'Kuskprestation',
          description: 'Driver win percentage and skill',
          typicalRange: '-0.4s to +0.4s',
          baseEffect: 'Top drivers: -0.2s, Poor drivers: +0.2s'
        },
        {
          key: 'trackFamiliarity' as keyof NormalizationWeights,
          label: 'Hemmaplan',
          description: 'Home track advantage',
          typicalRange: '-0.2s to 0s',
          baseEffect: 'Home track typically -0.1s advantage'
        },
        {
          key: 'driverForm' as keyof NormalizationWeights,
          label: 'Kuskform',
          description: 'Recent driver performance trend across last 20 starts',
          typicalRange: '-0.2s to +0.2s',
          baseEffect: 'Hot streak → faster; cold stretch → slower',
          isNew: true
        },
        {
          key: 'driverEmpirical' as keyof NormalizationWeights,
          label: 'Kuskstatistik, historisk',
          description: 'Race-format-specific driver win rate from calibration data',
          typicalRange: '-0.3s to +0.3s',
          baseEffect: 'Requires cached driver ratings from a calibration dataset',
          isNew: true
        },
        {
          key: 'trainerPerformance' as keyof NormalizationWeights,
          label: 'Tränarprestation',
          description: 'Trainer win percentage — above 12% = faster, below = slower',
          typicalRange: '-0.2s to +0.2s',
          baseEffect: 'Top trainers: -0.15s, Poor trainers: +0.15s',
          isNew: true
        },
      ]
    },
    {
      id: 'market',
      title: 'Marknad',
      description: 'Historical prices, live odds, and game bet distribution',
      factors: [
        {
          key: 'oddsHistorical' as keyof NormalizationWeights,
          label: 'Historiska odds',
          description: 'Average market expectation from recent starts',
          typicalRange: '-0.9s to +0.9s',
          baseEffect: 'Lower historical odds imply a stronger horse',
          isNew: true
        },
        {
          key: 'oddsLive' as keyof NormalizationWeights,
          label: 'Aktuella vinnarodds',
          description: 'Current win-pool odds for this race',
          typicalRange: '-0.9s to +0.9s',
          baseEffect: 'Lower live odds reduce the predicted time',
          isNew: true
        },
        {
          key: 'betDistribution' as keyof NormalizationWeights,
          label: 'Spelprocent',
          description: 'Share of game bets placed on the horse',
          typicalRange: '-0.9s to +0.9s',
          baseEffect: 'Higher betting support implies shorter odds',
          isNew: true
        },
      ]
    },
    {
      id: 'distance',
      title: 'Distans',
      description: 'Race and individual distance normalization',
      factors: [
        { 
          key: 'distanceAdjustment' as keyof NormalizationWeights, 
          label: 'Individuell distans',
          description: 'Individual vs race distance differences',
          typicalRange: '-0.3s to +0.3s',
          baseEffect: 'Different distances from race average'
        },
        { 
          key: 'raceDistanceAdjustment' as keyof NormalizationWeights, 
          label: 'Loppdistans',
          description: 'Non-linear normalization from 2140m reference to actual race distance',
          typicalRange: '-0.5s to +0.5s',
          baseEffect: 'Shorter races typically faster per km',
          isNew: true
        },
        { 
          key: 'volteStartDistancePenalty' as keyof NormalizationWeights, 
          label: 'Tillägg vid voltstart',
          description: 'Penalty for horses starting at different distance in volte races',
          typicalRange: '0s to +0.5s',
          baseEffect: 'Back markers get time penalty',
          isNew: true
        },
      ]
    }
  ];

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <Label htmlFor="weight-preset" className="text-sm">Modell</Label>
        <Select value={selectedPresetDetails?.name ?? 'custom'} onValueChange={name => {
          const preset = WEIGHT_PRESETS.find(p => p.name === name);
          if (preset) applyPreset(preset);
        }}>
          <SelectTrigger id="weight-preset" className="h-12 min-w-0 text-left"><SelectValue /></SelectTrigger>
          <SelectContent className="max-w-[calc(100vw-32px)]">
            <SelectItem value="custom" disabled>Anpassade vikter</SelectItem>
            {WEIGHT_PRESETS.map(preset => <SelectItem key={preset.name} value={preset.name} className="min-h-11 max-w-full">
              <span className="block whitespace-normal break-words">{preset.name}</span>
            </SelectItem>)}
          </SelectContent>
        </Select>
        {isExperimentalPreset && <p className="border-l-2 border-warning pl-3 text-xs text-muted-foreground">Experimentell modell. Inte verifierad live.</p>}
        {weights.fieldModel === 1 && <p className="border-l-2 border-border pl-3 text-xs text-muted-foreground">Standardmodell. Inte verifierad live.</p>}
      </section>
      <div className="flex items-center justify-between flex-wrap gap-2 border-y border-border py-3">
        <span className="text-xs text-muted-foreground">Viktkonfiguration</span>
        <div className="flex flex-wrap gap-1">
          <Button variant="ghost" size="icon" title="Återställ vikter" aria-label="Återställ vikter" onClick={resetToDefaults}><RotateCcw className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" title="Hämta sparade vikter" aria-label="Hämta sparade vikter" onClick={loadCustomDefaults}><FolderOpen className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" title="Spara som standard" aria-label="Spara som standard" onClick={saveAsDefault}><Save className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" title="Exportera modell" aria-label="Exportera modell" onClick={exportWeights}><Download className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" title="Importera modell" aria-label="Importera modell" onClick={importWeights}><Upload className="h-4 w-4" /></Button>
        </div>
      </div>
      <div>
        {weights.fieldModel === 1 ? (
          <p className="text-sm text-muted-foreground">
            Modellen rangordnar efter vinstchans och beräknar kilometertiden separat.
            Koefficienterna är fasta. Välj en annan modell för att justera vikterna.
          </p>
        ) : weightCategories.map(category => (
          <Collapsible key={category.id} open={!!expandedCategories[category.id]} onOpenChange={() => toggleCategory(category.id)} className="border-b border-border">
            <CollapsibleTrigger className="flex min-h-14 w-full items-center justify-between gap-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="min-w-0 text-sm font-medium">{category.title}</span>
              <span className="flex items-center gap-3 text-xs text-muted-foreground shrink-0">{category.factors.length} faktorer<ChevronDown className={`h-4 w-4 transition-transform ${expandedCategories[category.id] ? 'rotate-180' : ''}`} /></span>
            </CollapsibleTrigger>
            <CollapsibleContent>
              {category.factors.map(factor => (
                <div key={factor.key} className="space-y-3 border-t border-border/60 py-4">
                  <div className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-4">
                    <Label htmlFor={`weight-${factor.key}`} title={factor.description} className="text-sm leading-snug">{factor.label}</Label>
                    <Input id={`weight-${factor.key}`} type="number" value={weights[factor.key] ?? 0}
                      onChange={e => handleDirectWeightChange(factor.key, e.target.value)} min="0" max={NORMALIZATION_WEIGHT_MAX} step="0.001"
                      className="h-10 text-right num" />
                  </div>
                  <Slider aria-label={factor.label} value={[weights[factor.key] ?? 0]} onValueChange={value => handleWeightChange(factor.key, value)}
                    max={NORMALIZATION_WEIGHT_MAX} min={0} step={0.01} className="w-full py-2" />
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        ))}
      </div>
    </div>
  );
};

export default WeightManager;
