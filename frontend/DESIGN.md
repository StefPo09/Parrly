# Parrly visual system

## Typography and money

- Use the loaded Geist sans for interface text.
- Apply the `money-amount` class to every displayed or editable currency value, split, and balance. It enables tabular numerals so amounts align consistently.
- Keep amount precision tied to the currency's minor unit; do not use decorative number treatments that reduce legibility.

## Color and surfaces

- Use the selected group accent (`terracotta`, `forest`, `cobalt`, or `slate`) for primary actions and restrained emphasis. Do not assign unrelated colors to members or other UI elements.
- Keep most surfaces neutral: `#FAFAF9` canvas and `#FFFFFF` panels in light mode; `#111214` canvas and `#181A1F` panels in dark mode. Shared tokens live in `src/app/globals.css`.
- Prefer flat panels with a subtle one-pixel border or a clear tonal surface change. Avoid heavy card shadows, gradients, glow effects, and glassmorphism.
- Use color for meaning only where it improves comprehension, such as validation errors or positive/negative balances.

## Product UI

- Keep in-app screens task-first. Do not add generic SaaS marketing heroes, slogan blocks, feature grids, or promotional copy to group, expense, balance, and activity views.
- Use concise labels and context-specific empty states. Preserve a clear hierarchy between the current task, its data, and the next action.
- Apply these rules to dashboard, invite, expense, settlement, loading, and empty states so the product feels like one coherent interface.
