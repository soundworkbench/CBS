import * as React from 'react'
import { CircleAlert } from 'lucide-react'
import { cn } from './utils'

export interface FormSectionProps {
  title: React.ReactNode
  description?: React.ReactNode
  columns?: 1 | 2
  children: React.ReactNode
  className?: string
}

export function FormSection({ title, description, columns = 1, children, className }: FormSectionProps) {
  const heading = React.useId()
  return <section className={cn('sw-rc-section', className)} data-slot="form-section" aria-labelledby={heading}>
    <h3 id={heading}>{title}</h3>
    {description && <div className="sw-rc-help">{description}</div>}
    <div className="sw-rc-fields" data-columns={columns}>{children}</div>
  </section>
}

export interface FormFieldProps {
  label: React.ReactNode
  htmlFor?: string
  required?: boolean
  hint?: React.ReactNode
  error?: React.ReactNode
  span?: 1 | 2
  /** One control that forwards its id and accessibility props to the focusable element. */
  children: React.ReactElement<React.AriaAttributes & { id?: string; required?: boolean }>
  className?: string
}

export function FormField({ label, htmlFor, required, hint, error, span = 1, children, className }: FormFieldProps) {
  const base = React.useId()
  const id = htmlFor ?? children.props.id ?? base
  const mandatory = required ?? children.props.required
  const describedBy = [
    children.props['aria-describedby'],
    hint && `${base}-hint`,
    error && `${base}-error`,
  ].filter(Boolean).join(' ')

  return <div className={cn('sw-rc-field', className)} data-slot="form-field" data-span={span}>
    <label htmlFor={id} data-required={mandatory || undefined}>{label}</label>
    {React.cloneElement(children, {
      id,
      required: mandatory,
      'aria-required': mandatory ?? children.props['aria-required'],
      'aria-invalid': error ? true : children.props['aria-invalid'] ?? false,
      'aria-describedby': describedBy || undefined,
    })}
    {hint && <div className="sw-rc-help" id={`${base}-hint`}>{hint}</div>}
    {error && <div className="sw-rc-error" id={`${base}-error`} aria-live="polite">{error}</div>}
  </div>
}

export interface FormSummaryError {
  id?: string
  label?: string
  message: string
}

export interface FormSummaryAlertProps {
  title?: React.ReactNode
  errors: readonly FormSummaryError[]
  onErrorClick?(error: FormSummaryError): void
}

export function FormSummaryAlert({ title, errors, onErrorClick }: FormSummaryAlertProps) {
  if (!errors.length) return null
  return <div className="sw-rc-summary" data-slot="form-summary-alert" role="alert">
    <CircleAlert size={16} aria-hidden />
    <div>
      <strong>{title ?? `请检查以下 ${errors.length} 项`}</strong>
      <ul>
        {errors.map((error, index) => {
          const content = error.label ? `${error.label} · ${error.message}` : error.message
          return <li key={index}>
            {onErrorClick || error.id
              ? <button type="button" onClick={event => {
                if (onErrorClick) onErrorClick(error)
                else if (error.id) event.currentTarget.ownerDocument.getElementById(error.id)?.focus()
              }}>{content}</button>
              : content}
          </li>
        })}
      </ul>
    </div>
  </div>
}
