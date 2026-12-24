export type ModelTier = 'free' | 'pro' | 'ultra'

export interface ModelInfo {
  id: string
  label: string
  description: string
  tier: ModelTier
}

export const MODELS: ModelInfo[] = [
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', tier: 'pro', description: 'Reasoning frontier buat tugas kompleks (butuh akun Pro)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', tier: 'pro', description: 'Reasoning + coding kompleks (butuh Pro/Ultra)' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', tier: 'ultra', description: 'Reasoning agentic jarak jauh (butuh Ultra)' },
  { id: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro', tier: 'pro', description: 'Slot Pro legacy' },
  { id: 'gemini-auto', label: 'Gemini Auto', tier: 'free', description: 'Auto pilih model' },
  { id: 'gemini-helium', label: 'Gemini Helium', tier: 'free', description: 'Model harian (gratis)' },
  { id: 'gemini-3.5-flash-thinking', label: 'Flash Thinking', tier: 'free', description: 'Mode berpikir lebih dalam (gratis)' },
  { id: 'gemini-flash-lite', label: 'Flash Lite', tier: 'free', description: 'Paling cepat & ringan' }
]

export const DEFAULT_MODEL = 'gemini-4-argon'

export function tierLabel(tier: ModelTier): string {
  return tier === 'ultra' ? 'Ultra' : tier === 'pro' ? 'Pro' : 'Gratis'
}
