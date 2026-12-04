'use client';

import React, { useEffect, useRef, useState } from 'react';

// Campo que não grava no banco a cada tecla. Cada gravação de pedido recalcula a produção
// de todos os pedidos e redesenha a tela — nos computadores mais fracos, digitar "1500"
// virava 4 gravações seguidas (mais de 10 s). Aqui o texto muda na tela na hora e só grava
// quando a pessoa para de digitar (DELAY_MS), sai do campo, aperta Enter ou fecha a janela.
const DELAY_MS = 700;

type BaseProps = {
  value: string | number | null | undefined;
  onCommit: (value: string) => void;
};
type InputProps = BaseProps & { multiline?: false } &
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'defaultValue'>;
type TextareaProps = BaseProps & { multiline: true } &
  Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'defaultValue'>;

export default function DraftInput(props: InputProps | TextareaProps) {
  const { value, onCommit, multiline, ...rest } = props;
  const external = value === null || value === undefined ? '' : String(value);
  const [draft, setDraft] = useState(external);
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef<string | null>(null);
  const latest = useRef({ draft, external, onCommit });
  latest.current = { draft, external, onCommit };

  // Valor mudou por fora (outro computador, gravação concluída): mostra, se não estiver digitando
  useEffect(() => {
    if (!focused.current && !timer.current) setDraft(external);
    if (external === lastSent.current) lastSent.current = null;
  }, [external]);

  const flush = () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const { draft: d, external: ext, onCommit: commit } = latest.current;
    if (d !== ext && d !== lastSent.current) {
      lastSent.current = d;
      commit(d);
    }
  };

  // Fechou a janela com algo digitado e ainda não gravado
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChange = (v: string) => {
    setDraft(v);
    latest.current.draft = v;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, DELAY_MS);
  };

  if (multiline) {
    const { onFocus, onBlur, ...areaRest } = rest as Omit<TextareaProps, keyof BaseProps | 'multiline'>;
    return (
      <textarea
        {...areaRest}
        value={draft}
        onChange={(e) => handleChange(e.target.value)}
        onFocus={(e) => { focused.current = true; onFocus?.(e); }}
        onBlur={(e) => { focused.current = false; flush(); onBlur?.(e); }}
      />
    );
  }

  const { onFocus, onBlur, onKeyDown, ...inputRest } = rest as Omit<InputProps, keyof BaseProps | 'multiline'>;
  return (
    <input
      {...inputRest}
      value={draft}
      onChange={(e) => handleChange(e.target.value)}
      onFocus={(e) => { focused.current = true; onFocus?.(e); }}
      onBlur={(e) => { focused.current = false; flush(); onBlur?.(e); }}
      onKeyDown={(e) => { if (e.key === 'Enter') flush(); onKeyDown?.(e); }}
    />
  );
}
