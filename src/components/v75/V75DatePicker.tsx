
import React, { useState } from 'react';
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarIcon } from "lucide-react";
import { format } from "date-fns";
import { sv } from "date-fns/locale";
import { cn } from "@/lib/utils";

interface V75DatePickerProps {
  selectedDate: Date | undefined;
  onDateSelect: (date: Date | undefined) => void;
}

const V75DatePicker: React.FC<V75DatePickerProps> = ({ 
  selectedDate, 
  onDateSelect
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const handleDateSelect = (date: Date | undefined) => {
    onDateSelect(date);
    setIsOpen(false);
  };

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={selectedDate ? `Välj datum, ${format(selectedDate, 'd MMMM yyyy', { locale: sv })}` : 'Välj datum'}
          className={cn(
            "h-11 justify-start text-left font-medium px-2.5 sm:px-3 gap-2",
            !selectedDate && "text-muted-foreground"
          )}
        >
          <CalendarIcon className="h-4 w-4 text-muted-foreground" />
          <span>{selectedDate ? format(selectedDate, "d MMM", { locale: sv }) : "Datum"}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(320px,calc(100vw-24px))] p-0" align="start" collisionPadding={12} aria-label="Välj datum">
        <Calendar
          mode="single"
          selected={selectedDate}
          defaultMonth={selectedDate}
          locale={sv}
          onSelect={handleDateSelect}
          captionLayout="dropdown-buttons"
          fromYear={2020}
          toYear={new Date().getFullYear() + 1}
          className={cn("p-3 pointer-events-auto")}
        />
      </PopoverContent>
    </Popover>
  );
};

export default V75DatePicker;
