// Purpose: Provides generic single-table spec helpers that derive discriminated unions and result maps without duplicate definitions.

export type OperationSpec<Result, Params = never> = Readonly<{
  params: Params;
  result: Result;
}>;

export type TaggedUnionFromSpecs<Specs extends Record<string, Readonly<{ params: unknown }>>> = {
  [K in keyof Specs]: [Specs[K]["params"]] extends [never]
    ? Readonly<{ kind: K }>
    : Readonly<{ kind: K } & Specs[K]["params"]>;
}[keyof Specs];

export type ResultMapFromSpecs<Specs extends Record<string, Readonly<{ result: unknown }>>> = {
  [K in keyof Specs]: Specs[K]["result"];
};
