export type ModelTier = 'free' | 'pro' | 'ultra'

export interface ModelInfo {
  id: string
  label: string
  description: string
  tier: ModelTier
}

/** Urutan = ranking riset (AA Intelligence Index v5.0.1, Des 2026). */
export const MODELS: ModelInfo[] = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', tier: 'pro', description: 'Terbaik overall — coding agent & multi-step reasoning (AA 61)' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', tier: 'ultra', description: 'Long-context & agentic reasoning berat (AA 59–60)' },
  { id: 'gemini-helium', label: 'Gemini Helium', tier: 'free', description: 'Cepat & murah buat volume tinggi (AA 55; dulu Hydrogen)' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', tier: 'pro', description: 'Frontier generasi pertama (AA 50)' },
  { id: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro', tier: 'pro', description: 'Slot Pro legacy' },
  { id: 'gemini-3.5-flash-thinking', label: 'Flash Thinking', tier: 'free', description: 'Mode berpikir lama, output panjang (~20k char)' },
  { id: 'gemini-3.5-flash-thinking-lite', label: 'Flash Thinking Lite', tier: 'free', description: 'Thinking adaptif sesuai kebutuhan' },
  { id: 'gemini-flash-lite', label: 'Flash Lite', tier: 'free', description: 'Paling cepat & ringan' },
  { id: 'gemini-auto', label: 'Gemini Auto', tier: 'free', description: 'Router otomatis — gw eskalasi Helium → Neon → Carbon' }
]

export const DEFAULT_MODEL = 'gemini-4-neon'

export function tierLabel(tier: ModelTier | string): string {
  return tier === 'ultra' ? 'Ultra' : tier === 'pro' ? 'Pro' : 'Gratis'
}

export function modelLabel(id: string): string {
  return MODELS.find((m) => m.id === id)?.label || id
}
