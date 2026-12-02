"use client";
import { Command as Primitive } from "cmdk";
import { Search } from "lucide-react";
export const Command = Primitive;
export const CommandList = Primitive.List;
export const CommandEmpty = Primitive.Empty;
export const CommandGroup = Primitive.Group;
export function CommandInput(
  props: React.ComponentProps<typeof Primitive.Input>,
) {
  return (
    <div className="flex items-center gap-3 border-b border-border px-3 pb-4">
      <Search size={18} className="text-muted" aria-hidden="true" />
      <Primitive.Input
        className="min-h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted"
        {...props}
      />
    </div>
  );
}
export function CommandItem(
  props: React.ComponentProps<typeof Primitive.Item>,
) {
  return (
    <Primitive.Item
      className="popup-item state justify-between text-sm"
      {...props}
    />
  );
}
