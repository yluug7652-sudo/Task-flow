"use client";
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import {
  Slot,
  Select as SelectPrimitive,
  Checkbox as CheckboxPrimitive,
  Switch as SwitchPrimitive,
  Dialog as DialogPrimitive,
  DropdownMenu as DropdownPrimitive,
  Tooltip as TooltipPrimitive,
  Tabs as TabsPrimitive,
  Avatar as AvatarPrimitive,
  Toast as ToastPrimitive,
} from "radix-ui";
import { Check, ChevronDown, X, Info, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "state inline-flex min-h-11 items-center justify-center gap-2 rounded-sm px-4 text-sm font-semibold disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary",
        secondary: "bg-raised text-foreground hover:bg-hover",
        outline: "bg-raised text-foreground hover:bg-hover",
        ghost:
          "bg-transparent text-muted hover:bg-raised hover:text-foreground",
        danger: "bg-danger-tint text-danger hover:bg-hover",
      },
      size: {
        default: "h-11",
        sm: "min-h-11 px-3",
        icon: "h-11 w-11 shrink-0 p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      {...(!asChild ? { type: "button" as const } : {})}
      {...props}
    />
  );
}
export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input className={cn("control state text-sm", className)} {...props} />
  );
}
export function Textarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn("control state min-h-28 resize-y text-sm", className)}
      {...props}
    />
  );
}
export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label className={cn("text-sm font-medium", className)} {...props} />;
}
export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.ComponentProps<"span"> & {
  tone?: "neutral" | "primary" | "accent" | "success" | "warning" | "danger";
}) {
  const tones = {
    neutral: "bg-raised text-muted",
    primary: "bg-primary-tint text-primary",
    accent: "bg-accent-tint text-accent",
    success: "bg-success-tint text-success",
    warning: "bg-warning-tint text-warning",
    danger: "bg-danger-tint text-danger",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("rounded-lg bg-surface p-5 sm:p-6", className)}
      {...props}
    />
  );
}
export function CardHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return <div className={cn("mb-5 space-y-1.5", className)} {...props} />;
}
export function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 className={cn("text-lg font-semibold", className)} {...props} />;
}
export function CardDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return <p className={cn("text-sm text-muted", className)} {...props} />;
}
export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;
export function SelectTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "control state flex items-center justify-between gap-4 text-left text-sm",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon>
        <ChevronDown size={16} aria-hidden="true" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}
export function SelectContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position="popper"
        sideOffset={8}
        className={cn("popup", className)}
        {...props}
      >
        <SelectPrimitive.ScrollUpButton className="p-1 text-center">
          ↑
        </SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className="p-1 text-center">
          ↓
        </SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}
export function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      className={cn("popup-item relative justify-between text-sm", className)}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator>
        <Check size={16} aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
export function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <span className="inline-flex min-h-11 min-w-11 items-center">
      <CheckboxPrimitive.Root
        className={cn("checkbox state", className)}
        {...props}
      >
        <CheckboxPrimitive.Indicator>
          <Check size={16} aria-hidden="true" />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
    </span>
  );
}
export function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <span className="inline-flex min-h-11 items-center">
      <SwitchPrimitive.Root
        className={cn("switch state", className)}
        {...props}
      >
        <SwitchPrimitive.Thumb className="switch-thumb" />
      </SwitchPrimitive.Root>
    </span>
  );
}
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
export function DialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-overlay" />
      <DialogPrimitive.Content
        className={cn("dialog-content", className)}
        {...props}
      >
        {children}
        <DialogPrimitive.Close asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Закрыть диалог"
            className="absolute right-3 top-3"
          >
            <X size={18} />
          </Button>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
export function DialogHeader({ children }: React.PropsWithChildren) {
  return <div className="mb-6 space-y-2 pr-10">{children}</div>;
}
export function DialogFooter({ children }: React.PropsWithChildren) {
  return (
    <div className="mt-6 flex flex-wrap justify-end gap-3">{children}</div>
  );
}
export const Sheet = Dialog;
export const SheetTrigger = DialogTrigger;
export const SheetClose = DialogClose;
export const SheetTitle = DialogTitle;
export const SheetDescription = DialogDescription;
export function SheetContent({
  side = "right",
  className,
  ...props
}: React.ComponentProps<typeof DialogContent> & { side?: "left" | "right" }) {
  return (
    <DialogContent
      className={cn("sheet-content", className)}
      data-side={side}
      {...props}
    />
  );
}
export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;
export function DropdownMenuContent({
  className,
  ...props
}: React.ComponentProps<typeof DropdownPrimitive.Content>) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        sideOffset={8}
        align="end"
        className={cn("popup", className)}
        {...props}
      />
    </DropdownPrimitive.Portal>
  );
}
export function DropdownMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof DropdownPrimitive.Item>) {
  return (
    <DropdownPrimitive.Item
      className={cn("popup-item text-sm", className)}
      {...props}
    />
  );
}
export function DropdownMenuSeparator() {
  return <DropdownPrimitive.Separator className="my-2 h-px bg-border" />;
}
export function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof DropdownPrimitive.Label>) {
  return (
    <DropdownPrimitive.Label
      className={cn("px-3 py-2 text-xs text-muted", className)}
      {...props}
    />
  );
}
export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;
export function TooltipContent({
  className,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={8}
        className={cn("popup max-w-64 min-w-0 px-3 py-2 text-xs", className)}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
export const Tabs = TabsPrimitive.Root;
export function TabsList({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        "inline-flex max-w-full gap-1 overflow-x-auto rounded-md bg-sidebar p-1",
        className,
      )}
      {...props}
    />
  );
}
export function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "tabs-trigger state min-h-11 whitespace-nowrap rounded-sm px-3 text-xs text-muted hover:text-foreground sm:px-4 sm:text-sm data-[state=active]:bg-raised data-[state=active]:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
export function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn("mt-6", className)} {...props} />;
}
export function Avatar({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Root>) {
  return (
    <AvatarPrimitive.Root
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-tint text-sm font-semibold text-primary",
        className,
      )}
      {...props}
    >
      {children}
    </AvatarPrimitive.Root>
  );
}
export const AvatarImage = AvatarPrimitive.Image;
export const AvatarFallback = AvatarPrimitive.Fallback;
export function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      className={cn("skeleton h-4", className)}
      {...props}
    />
  );
}
export function EmptyState({
  icon: Icon = Info,
  title,
  description,
  children,
  compact = false,
}: {
  icon?: React.ElementType;
  title: string;
  description: string;
  children?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center text-center",
        compact ? "gap-3 py-6" : "gap-5 py-12",
      )}
    >
      <div className="relative flex size-20 items-center justify-center rounded-xl bg-raised text-primary">
        <Icon size={28} aria-hidden="true" />
        <span className="absolute -right-1 -top-1 size-3 rounded-full bg-accent" />
      </div>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="max-w-md text-sm text-muted">{description}</p>
      {children}
    </div>
  );
}
type ToastMessage = {
  id: number;
  title: string;
  description?: string;
  open: boolean;
};
const ToastContext = React.createContext<
  (title: string, description?: string) => void
>(() => {
  throw new Error("ToastProvider is missing");
});
export function ToastProvider({ children }: React.PropsWithChildren) {
  const [toast, setToast] = React.useState<ToastMessage | null>(null);
  const id = React.useRef(0);
  const notify = React.useCallback(
    (title: string, description?: string) =>
      setToast({ id: ++id.current, title, description, open: true }),
    [],
  );
  return (
    <ToastContext.Provider value={notify}>
      <ToastPrimitive.Provider duration={Infinity}>
        {children}
        {toast && (
          <ToastPrimitive.Root
            key={toast.id}
            open={toast.open}
            onOpenChange={(open) => setToast((t) => (t ? { ...t, open } : t))}
            className="flex items-start gap-3 rounded-lg bg-raised p-4 shadow-overlay"
          >
            <Check className="mt-1 text-success" size={18} aria-hidden="true" />
            <div className="flex-1 space-y-1">
              <ToastPrimitive.Title className="text-sm font-semibold">
                {toast.title}
              </ToastPrimitive.Title>
              {toast.description && (
                <ToastPrimitive.Description className="text-xs text-muted">
                  {toast.description}
                </ToastPrimitive.Description>
              )}
            </div>
            <ToastPrimitive.Close asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Закрыть уведомление"
              >
                <X size={16} />
              </Button>
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        )}
        <ToastPrimitive.Viewport
          label="Уведомления интерфейса (F8)"
          className="fixed bottom-24 right-4 z-70 flex w-80 max-w-[calc(100vw-var(--spacing)*8)] list-none flex-col gap-3 outline-none lg:bottom-6 lg:right-6"
        />
      </ToastPrimitive.Provider>
    </ToastContext.Provider>
  );
}
export function useToast() {
  return React.useContext(ToastContext);
}
export function LinkArrow() {
  return <ArrowUpRight size={16} aria-hidden="true" />;
}
