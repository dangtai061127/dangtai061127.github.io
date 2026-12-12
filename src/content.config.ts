import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
export const collections = {
  writeups: defineCollection({
    loader: glob({ pattern: '**/*.md', base: './src/content/writeups' }),
    schema: z.object({ title: z.string(), date: z.coerce.date(), summary: z.string(), tags: z.array(z.string()).default([]), draft: z.boolean().default(false), platform: z.string().optional(), difficulty: z.string().optional(), category: z.string().optional(), image: z.string().optional(), featured: z.boolean().default(false), tools: z.array(z.string()).default([]), mitre: z.array(z.string()).default([]), skills: z.array(z.string()).default([]) }),
  }),
};
