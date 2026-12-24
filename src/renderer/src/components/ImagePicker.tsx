import { useRef, useState } from 'react'
import { fileToDataUrl } from '../lib'

interface Props {
  images: string[]
  onChange: (imgs: string[]) => void
  max?: number
  label?: string
}

export function ImagePicker({ images, onChange, max = 4, label = 'Lampirkan gambar' }: Props): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const pick = async (files: FileList | null): Promise<void> => {
    if (!files || !files.length) return
    setBusy(true)
    const next = [...images]
    for (const f of Array.from(files)) {
      if (next.length >= max) break
      try {
        next.push(await fileToDataUrl(f))
      } catch {
        /* file bukan gambar / gagal decode */
      }
    }
    setBusy(false)
    onChange(next)
  }

  return (
    <div className="img-picker">
      {images.length > 0 && (
        <div className="img-thumbs">
          {images.map((url, i) => (
            <div className="img-thumb" key={i}>
              <img src={url} alt="" />
              <button className="img-x" title="Hapus gambar" onClick={() => onChange(images.filter((_, x) => x !== i))}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void pick(e.target.files)
          e.target.value = ''
        }}
      />
      <button type="button" className="btn sm" disabled={busy || images.length >= max} onClick={() => inputRef.current?.click()}>
        {busy ? 'Memproses gambar…' : `+ ${label} (${images.length}/${max})`}
      </button>
    </div>
  )
}
