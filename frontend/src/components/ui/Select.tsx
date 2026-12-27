import { useId } from 'react'
import type { SelectHTMLAttributes } from 'react'
import { ChevronDown } from 'lucide-react'
import './Select.css'

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string
  hint?: string
  error?: string
  options: { label: string; value: string }[]
}

function Select({
  label,
  hint,
  error,
  options,
  id,
  className = '',
  ...props
}: SelectProps) {
  const generatedId = useId()
  const selectId = id ?? generatedId

  return (
    <div className="select-field">
      {label && <label htmlFor={selectId}>{label}</label>}

      <div className="select-wrapper">
        <select
          id={selectId}
          className={`form-select ${error ? 'form-select-error' : ''} ${className}`}
          aria-invalid={Boolean(error)}
          aria-describedby={
            error ? `${selectId}-error` : hint ? `${selectId}-hint` : undefined
          }
          {...props}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <ChevronDown size={15} aria-hidden="true" />
      </div>

      {error && <span className="select-error" id={`${selectId}-error`}>{error}</span>}
      {!error && hint && <span className="select-hint" id={`${selectId}-hint`}>{hint}</span>}
    </div>
  )
}

export default Select