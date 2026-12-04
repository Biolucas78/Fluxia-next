'use client';

import React, { useEffect, useRef, useState } from 'react';

// Também serve para campos de edição dentro de janelas grandes (modal do pedido): o texto fica
// no próprio campo e só repassa ao modal após `delay`, sem redesenhar a janela inteira por tecla.
//
// Campo que não grava no banco a cada tecla. Cada gravação de pedido recalcula a produção
// de todos os pedidos e redesenha a tela — nos computadores mais fracos, digitar "1500"
// virava 4 gravações seguidas (mais de 10 s). Aqui o texto muda na tela na hora e só grava
// quando a pessoa para de digitar (DELAY_MS), sai do campo, aperta Enter ou fecha a janela.
const DELAY_MS = 700;

type BaseProps = {
  value: string | number | null | undefined;
  onCommit: (value: string) => void;
  // Espera sem digitar antes de repassar (ms). Campos que só mudam a tela (sem gravar no banco)
  // usam um valor curto, para botões que dependem do texto (ex: "Buscar cliente") ligarem logo.
  delay?: number;
};
type InputProps = BaseProps & { multiline?: false } &
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'defaultValue'>;
type TextareaProps = BaseProps & { multiline: true } &
  Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'defaultValue'>;

export default function DraftInput(props: InputProps | TextareaProps) {
  const { value, onCommit, multiline, delay = DELAY_MS, ...rest } = props;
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

  // Apertou o mouse/dedo fora do campo (ex: botão "Salvar"): repassa o texto ANTES do clique.
  // Não depende do campo perder o foco — no Safari, clicar num botão nem sempre tira o foco.
  const elRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  useEffect(() => {
    if (!isFocused) return;
    const onPointerDown = (e: PointerEvent) => {
      if (elRef.current && !elRef.current.contains(e.target as Node)) flush();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [isFocused]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChange = (v: string) => {
    setDraft(v);
    latest.current.draft = v;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, delay);
  };

  if (multiline) {
    const { onFocus, onBlur, ...areaRest } = rest as Omit<TextareaProps, keyof BaseProps | 'multiline'>;
    return (
      <textarea
        {...areaRest}
        ref={(el) => { elRef.current = el; }}
        value={draft}
        onChange={(e) => handleChange(e.target.value)}
        onFocus={(e) => { focused.current = true; setIsFocused(true); onFocus?.(e); }}
        onBlur={(e) => { focused.current = false; setIsFocused(false); flush(); onBlur?.(e); }}
      />
    );
  }

  const { onFocus, onBlur, onKeyDown, ...inputRest } = rest as Omit<InputProps, keyof BaseProps | 'multiline'>;
  return (
    <input
      {...inputRest}
      ref={(el) => { elRef.current = el; }}
      value={draft}
      onChange={(e) => handleChange(e.target.value)}
      onFocus={(e) => { focused.current = true; setIsFocused(true); onFocus?.(e); }}
      onBlur={(e) => { focused.current = false; setIsFocused(false); flush(); onBlur?.(e); }}
      onKeyDown={(e) => { if (e.key === 'Enter') flush(); onKeyDown?.(e); }}
    />
  );
}
