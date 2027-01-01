import type { ImgHTMLAttributes } from 'react'
import './Avatar.css'

type AvatarProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  name: string
  src?: string
  size?: 'sm' | 'md' | 'lg'
}

function Avatar({
  name,
  src,
  size = 'md',
  className = '',
  ...props
}: AvatarProps) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()

  return (
    <span
      className={`avatar avatar-${size} ${className}`}
      title={name}
      aria-label={name}
    >
      {src ? (
        <img src={src} alt="" {...props} />
      ) : (
        initials || '?'
      )}
    </span>
  )
}

export default Avatar