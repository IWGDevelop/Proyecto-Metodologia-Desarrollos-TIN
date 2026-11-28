import Image from 'next/image'
import { cn } from '@/lib/utils'

interface Props {
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Fondo sobre el que se muestra: en oscuro la palabra "Tickets" va en blanco, en claro en negro. */
  fondo?: 'oscuro' | 'claro'
  className?: string
}

// Alto del logo en px (la imagen mantiene su proporción 1200x550)
const alturas = { sm: 40, md: 48, lg: 72, xl: 132 }
const PROPORCION = 1200 / 550

/** Ícono de TIN-TICKETS (solo la marca, fondo transparente). */
export function TinTicketsLogoIcon({ px = 36 }: { px?: number }) {
  return <Image src="/tickets/tin-tickets-icono.png" alt="TIN-TICKETS" width={px} height={px} priority />
}

export function TinTicketsLogo({ size = 'md', fondo = 'oscuro', className }: Props) {
  const alto = alturas[size]
  return (
    <Image
      src={fondo === 'oscuro' ? '/tickets/tin-tickets-logo-oscuro.png' : '/tickets/tin-tickets-logo-claro.png'}
      alt="TIN-TICKETS"
      width={Math.round(alto * PROPORCION)}
      height={alto}
      priority
      className={cn('h-auto select-none', className)}
    />
  )
}
