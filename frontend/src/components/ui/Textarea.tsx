import { useId } from 'react'
import type { TextareaHTMLAttributes } from 'react'
import './Textarea.css'

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label?: string
  hint?: string
  error?: string
}

function Textarea({
  label,
  hint,
  error,
  id,
  className = '',
  ...props
}: TextareaProps) {
  const generatedId = useId()
  const textareaId = id ?? generatedId

  return (
    <div className="textarea-field">
      {label && <label htmlFor={textareaId}>{label}</label>}

      <textarea
        id={textareaId}
        className={`form-textarea ${error ? 'form-textarea-error' : ''} ${className}`}
        aria-invalid={Boolean(error)}
        aria-describedby={
          error ? `${textareaId}-error` : hint ? `${textareaId}-hint` : undefined
        }
        {...props}
      />

      {error && <span className="textarea-error" id={`${textareaId}-error`}>{error}</span>}
      {!error && hint && <span className="textarea-hint" id={`${textareaId}-hint`}>{hint}</span>}
    </div>
  )
}

export default Textarea