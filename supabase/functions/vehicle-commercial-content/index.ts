import { createCommercialContentHandler } from "./handler.mjs";

Deno.serve(createCommercialContentHandler({ settings: (name: string) => Deno.env.get(name) }));
