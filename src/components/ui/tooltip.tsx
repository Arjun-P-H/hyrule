"use client"

import * as React from "react"
import { createPortal } from "react-dom"

import { cn } from "@/lib/utils"

const TooltipDelayContext = React.createContext(0)

type TooltipContextValue = {
  open: boolean
  tooltipId: string
  anchorRef: React.RefObject<HTMLSpanElement | null>
  show: (immediate?: boolean) => void
  hide: () => void
}

const TooltipContext = React.createContext<TooltipContextValue | null>(null)

function TooltipProvider({
  delayDuration = 0,
  children,
}: {
  delayDuration?: number
  children: React.ReactNode
}) {
  return (
    <TooltipDelayContext.Provider value={delayDuration}>
      {children}
    </TooltipDelayContext.Provider>
  )
}

function Tooltip({ children }: { children: React.ReactNode }) {
  const delay = React.useContext(TooltipDelayContext)
  const [open, setOpen] = React.useState(false)
  const tooltipId = React.useId()
  const anchorRef = React.useRef<HTMLSpanElement | null>(null)
  const timerRef = React.useRef<number | null>(null)

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const show = React.useCallback(
    (immediate = false) => {
      clearTimer()
      if (immediate || delay <= 0) {
        setOpen(true)
      } else {
        timerRef.current = window.setTimeout(() => setOpen(true), delay)
      }
    },
    [clearTimer, delay],
  )

  const hide = React.useCallback(() => {
    clearTimer()
    setOpen(false)
  }, [clearTimer])

  React.useEffect(() => clearTimer, [clearTimer])

  React.useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, hide])

  const value = React.useMemo(
    () => ({ open, tooltipId, anchorRef, show, hide }),
    [open, tooltipId, show, hide],
  )

  return <TooltipContext.Provider value={value}>{children}</TooltipContext.Provider>
}

function TooltipTrigger({
  asChild: _asChild,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { asChild?: boolean }) {
  const ctx = React.useContext(TooltipContext)
  const describedBy = ctx?.open ? ctx.tooltipId : undefined
  const child = React.isValidElement<{ "aria-describedby"?: string }>(children)
    ? React.cloneElement(children, { "aria-describedby": describedBy })
    : children
  return (
    <span
      ref={ctx?.anchorRef}
      data-slot="tooltip-trigger"
      className="inline-flex"
      onMouseEnter={(e) => {
        props.onMouseEnter?.(e)
        ctx?.show(false)
      }}
      onMouseLeave={(e) => {
        props.onMouseLeave?.(e)
        ctx?.hide()
      }}
      onFocus={(e) => {
        props.onFocus?.(e)
        ctx?.show(true)
      }}
      onBlur={(e) => {
        props.onBlur?.(e)
        ctx?.hide()
      }}
    >
      {child}
    </span>
  )
}

function TooltipContent({
  className,
  sideOffset = 6,
  children,
}: {
  className?: string
  sideOffset?: number
  children: React.ReactNode
}) {
  const ctx = React.useContext(TooltipContext)
  const tipRef = React.useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = React.useState<{ top: number; left: number } | null>(null)

  React.useLayoutEffect(() => {
    if (!ctx?.open || !ctx.anchorRef.current || !tipRef.current) {
      setPos(null)
      return
    }
    const anchor = ctx.anchorRef.current.getBoundingClientRect()
    const tip = tipRef.current.getBoundingClientRect()
    const pad = 8
    const left = Math.max(
      pad,
      Math.min(
        window.innerWidth - tip.width - pad,
        anchor.left + anchor.width / 2 - tip.width / 2,
      ),
    )
    const spaceAbove = anchor.top
    const top =
      spaceAbove >= tip.height + sideOffset + pad
        ? anchor.top - tip.height - sideOffset
        : anchor.bottom + sideOffset
    setPos({ top, left })
  }, [ctx?.open, ctx?.anchorRef, sideOffset, children])

  if (!ctx?.open || typeof document === "undefined") return null

  return createPortal(
    <div
      ref={tipRef}
      id={ctx.tooltipId}
      role="tooltip"
      data-slot="tooltip-content"
      style={{
        position: "fixed",
        top: pos ? pos.top : -9999,
        left: pos ? pos.left : -9999,
        visibility: pos ? "visible" : "hidden",
      }}
      className={cn(
        "bg-primary text-primary-foreground pointer-events-none z-50 w-fit max-w-[calc(100vw-16px)] rounded-md px-3 py-1.5 text-xs text-balance shadow-md",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
