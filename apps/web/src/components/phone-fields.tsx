"use client";

import { useEffect, useState } from "react";
import { Input, Select } from "@goyal/ui";
import { COUNTRY_DIALS } from "@/lib/leads/phone";

interface PhoneFieldsProps {
  dial: string;
  national: string;
  error?: string;
  onDialChange: (dial: string) => void;
  onNationalChange: (national: string) => void;
}

function isoForDial(dial: string, preferredIso?: string) {
  if (preferredIso) {
    const preferred = COUNTRY_DIALS.find((c) => c.iso === preferredIso && c.dial === dial);
    if (preferred) return preferred.iso;
  }
  return COUNTRY_DIALS.find((c) => c.dial === dial)?.iso || "IN";
}

export function PhoneFields({
  dial,
  national,
  error,
  onDialChange,
  onNationalChange,
}: PhoneFieldsProps) {
  const [iso, setIso] = useState(() => isoForDial(dial));

  useEffect(() => {
    setIso((current) => isoForDial(dial, current));
  }, [dial]);

  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,11rem)_1fr]">
      <Select
        label="Country code"
        value={iso}
        onChange={(e) => {
          const next = COUNTRY_DIALS.find((c) => c.iso === e.target.value) || COUNTRY_DIALS[0];
          setIso(next.iso);
          onDialChange(next.dial);
        }}
        options={COUNTRY_DIALS.map((c) => ({ value: c.iso, label: c.label }))}
      />
      <Input
        label="Mobile"
        value={national}
        onChange={(e) => onNationalChange(e.target.value)}
        placeholder={dial === "91" ? "10-digit mobile" : "Mobile number"}
        inputMode="tel"
        error={error}
      />
    </div>
  );
}
