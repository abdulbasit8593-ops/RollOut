/**
 * Tiny typing helper for registrations: infers the params type from the zod
 * schema so every handler sees typed params without a cast.
 */
import type { z } from "zod";
import type { CommandBus, CommandHandler } from "../kernel/commands/bus";
import type { CommandSpec } from "../kernel/protocol/commands";

export type SpecOf<S extends z.ZodType, R> = Omit<CommandSpec<z.output<S>, R>, "params"> & { params: S };

export function reg<S extends z.ZodType, R = void>(bus: CommandBus, spec: SpecOf<S, R>, handler: CommandHandler<z.output<S>, R>): void {
  bus.registerCommand(spec as unknown as CommandSpec<z.output<S>, R>, handler);
}
