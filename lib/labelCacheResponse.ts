import { NextResponse } from 'next/server';
import { daceCache } from '@/lib/daceCache';
import { texLabelCache } from '@/lib/texLabelCache';
import { frenetLabelCache } from '@/lib/frenetLabelCache';

/**
 * Entrega um PDF guardado em memória pela emissão (TEX, Frenet ou DACE dos Correios).
 * Devolve null se `tipo` não for um desses — aí quem chamou segue com a própria lógica.
 *
 * A memória só existe dentro da função que emitiu: por isso o link gerado na emissão aponta
 * para o GET de `/api/shipping/label` (mesma função do POST), não para `/label/download`,
 * que no Vercel é outra função e não enxerga esses PDFs.
 */
export function serveCachedLabel(searchParams: URLSearchParams): Response | null {
  const tipo = searchParams.get('tipo');
  if (tipo !== 'tex' && tipo !== 'frenet' && tipo !== 'dce') return null;

  const token = searchParams.get('token');
  if (!token) return NextResponse.json({ error: 'Token não informado.' }, { status: 400 });

  let pdf: Buffer | undefined;
  let filename: string;
  let notFound: string;
  if (tipo === 'tex') {
    pdf = texLabelCache.get(token);
    filename = `etiqueta-tex-${token}.pdf`;
    notFound = 'Etiqueta TEX não encontrada ou expirada (30 min).';
  } else if (tipo === 'frenet') {
    pdf = frenetLabelCache.get(token);
    filename = `etiqueta-frenet-${token}.pdf`;
    notFound = 'Etiqueta Frenet não encontrada ou expirada (30 min).';
  } else {
    const base64 = daceCache.get(token);
    pdf = base64 ? Buffer.from(base64, 'base64') : undefined;
    filename = `dace-${token}.pdf`;
    notFound = 'DACE nao encontrada ou expirada.';
  }

  if (!pdf) return NextResponse.json({ error: notFound }, { status: 404 });
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
