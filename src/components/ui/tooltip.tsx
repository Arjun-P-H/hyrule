"use client"

import * as React from "react"
import { createPortal } from "react-dom"

import { cn } from "@/lib/utils"

const TooltipDelayContext = React.createContext(0)

type TooltipContextValue = {
  open: boolean
  tooltipId: string
  anchorRef: React.RefObject<HTMLElement | null>
  setAnchor: (node: HTMLElement | null) => void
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
  const anchorRef = React.useRef<HTMLElement | null>(null)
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
    () => ({
      open,
      tooltipId,
      anchorRef,
      setAnchor: (node: HTMLElement | null) => {
        anchorRef.current = node
      },
      show,
      hide,
    }),
    [open, tooltipId, show, hide],
  )

  return <TooltipContext.Provider value={value}>{children}</TooltipContext.Provider>
}

type TriggerChildProps = {
  "aria-describedby"?: string
}

function TooltipTrigger({
  asChild: _asChild,
  className,
  children,
  onMouseEnter,
  onMouseLeave,
  onPointerDown,
  onTouchStart,
  onFocus,
  onBlur,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { asChild?: boolean }) {
  const ctx = React.useContext(TooltipContext)
  const pointerFocusRef = React.useRef(false)
  const touchRecentRef = React.useRef(false)
  const pointerTimerRef = React.useRef<number | null>(null)
  const touchTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (pointerTimerRef.current !== null) window.clearTimeout(pointerTimerRef.current)
      if (touchTimerRef.current !== null) window.clearTimeout(touchTimerRef.current)
    }
  }, [])

  const markPointer = () => {
    pointerFocusRef.current = true
    if (pointerTimerRef.current !== null) window.clearTimeout(pointerTimerRef.current)
    pointerTimerRef.current = window.setTimeout(() => {
      pointerFocusRef.current = false
      pointerTimerRef.current = null
    }, 0)
  }

  const markTouch = () => {
    touchRecentRef.current = true
    if (touchTimerRef.current !== null) window.clearTimeout(touchTimerRef.current)
    touchTimerRef.current = window.setTimeout(() => {
      touchRecentRef.current = false
      touchTimerRef.current = null
    }, 700)
  }

  const handleTouchStart = (e: React.TouchEvent<HTMLSpanElement>) => {
    markTouch()
    markPointer()
    ctx?.hide()
    onTouchStart?.(e)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === "touch") {
      markTouch()
    }
    markPointer()
    ctx?.hide()
    onPointerDown?.(e)
  }

  const handleMouseEnter = (e: React.MouseEvent<HTMLSpanElement>) => {
    onMouseEnter?.(e)
    if (touchRecentRef.current) return
    ctx?.show(false)
  }

  const handleMouseLeave = (e: React.MouseEvent<HTMLSpanElement>) => {
    onMouseLeave?.(e)
    ctx?.hide()
  }

  const handleFocus = (e: React.FocusEvent<HTMLSpanElement>) => {
    onFocus?.(e)
    if (pointerFocusRef.current || touchRecentRef.current) {
      pointerFocusRef.current = false
      return
    }
    ctx?.show(true)
  }

  const handleBlur = (e: React.FocusEvent<HTMLSpanElement>) => {
    pointerFocusRef.current = false
    onBlur?.(e)
    ctx?.hide()
  }

  const child = React.isValidElement<TriggerChildProps>(children)
    ? React.cloneElement(children, {
        "aria-describedby": ctx?.open
          ? [children.props["aria-describedby"], ctx.tooltipId]
              .filter(Boolean)
              .join(" ")
          : children.props["aria-describedby"],
      })
    : children

  return (
    <span
      {...props}
      ref={ctx?.setAnchor as React.Ref<HTMLSpanElement> | undefined}
      data-slot="tooltip-trigger"
      className={cn("inline-flex", className)}
      onTouchStart={handleTouchStart}
      onPointerDown={handlePointerDown}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {child}
    </span>
  )
}

function TooltipContent({
  className,
  sideOffset = 6,
  children,
  style,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  sideOffset?: number
}) {
  const ctx = React.useContext(TooltipContext)
  const tipRef = React.useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = React.useState<{ top: number; left: number } | null>(null)
  const open = Boolean(ctx?.open)

  const updatePosition = React.useCallback(() => {
    const anchorEl = ctx?.anchorRef.current
    const tipEl = tipRef.current
    if (!open || !anchorEl || !tipEl) return

    const anchor = anchorEl.getBoundingClientRect()
    const tip = tipEl.getBoundingClientRect()
    const pad = 8
    const maxLeft = Math.max(pad, window.innerWidth - tip.width - pad)
    const left = Math.max(
      pad,
      Math.min(maxLeft, anchor.left + anchor.width / 2 - tip.width / 2),
    )

    const spaceAbove = anchor.top - pad
    const spaceBelow = window.innerHeight - anchor.bottom - pad
    const needed = tip.height + sideOffset
    const placeAbove =
      spaceAbove >= needed || (spaceBelow < needed && spaceAbove >= spaceBelow)
    const rawTop = placeAbove
      ? anchor.top - tip.height - sideOffset
      : anchor.bottom + sideOffset
    const maxTop = Math.max(pad, window.innerHeight - tip.height - pad)
    const top = Math.max(pad, Math.min(maxTop, rawTop))

    setPos((prev) =>
      prev && Math.abs(prev.top - top) < 0.5 && Math.abs(prev.left - left) < 0.5
        ? prev
        : { top, left },
    )
  }, [open, ctx?.anchorRef, sideOffset])

  React.useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    updatePosition()

    const tipEl = tipRef.current
    const ro =
      tipEl && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updatePosition)
        : null
    if (ro && tipEl) ro.observe(tipEl)

    window.addEventListener("resize", updatePosition, { passive: true })
    window.addEventListener("scroll", updatePosition, { passive: true, capture: true })
    return () => {
      ro?.disconnect()
      window.removeEventListener("resize", updatePosition)
      window.removeEventListener("scroll", updatePosition, true)
    }
  }, [open, updatePosition])

  if (!open || typeof document === "undefined") return null

  return createPortal(
    <div
      {...props}
      ref={tipRef}
      id={props.id ?? ctx?.tooltipId}
      role="tooltip"
      data-slot="tooltip-content"
      style={{
        ...style,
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
