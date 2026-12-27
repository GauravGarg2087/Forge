
import { useId } from 'react'
import type { InputHTMLAttributes } from 'react'
import './Input.css'

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  label?: string
  hint?: string
  error?: string
}

function Input({
  label,
  hint,
  error,
  id,
  className = '',
  ...props
}: InputProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId

  return (
    <div className="input-field">
      {label && <label htmlFor={inputId}>{label}</label>}

      <input
        id={inputId}
        className={`form-input ${error ? 'form-input-error' : ''} ${className}`}
        aria-invalid={Boolean(error)}
        aria-describedby={
          error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined
        }
        {...props}
      />

      {error && (
        <span className="input-error" id={`${inputId}-error`}>
          {error}
        </span>
      )}

      {!error && hint && (
        <span className="input-hint" id={`${inputId}-hint`}>
          {hint}
        </span>
      )}
    </div>
  )
}

export default Input
