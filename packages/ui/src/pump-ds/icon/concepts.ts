import type { IconName } from './registry.js';

/**
 * One icon per concept (#540, #523): a concept shows the same glyph wherever
 * it appears — sidebar, page tabs, the Reports sub-navigation and the command
 * palette. "Tanks" in Inventory and "Tanks" in Station are the same concept, so
 * they read the same entry here.
 *
 * A page and the tab that lists its records are one concept, so they share a
 * key ("Expenses" in the sidebar, the Expenses tab, ⌘K "New expense").
 *
 * Owner-confirmed picks (no obvious glyph): branding → palette, rules →
 * sliders, report templates → layout.
 *
 * The map runs one way, concept → glyph. Some glyphs serve several concepts
 * (truck: suppliers + decantations; wallet: collections + payments; clock:
 * history + shift templates; pump: shifts + live shift; package: inventory +
 * product stock + products; arrow-left-right: movements + transfers), so never
 * look a concept up from its glyph.
 */
export const CONCEPT_ICON = {
  // Sidebar pages
  dashboard: 'dashboard',
  shifts: 'pump',
  inventory: 'package',
  pricing: 'tag',
  suppliers: 'truck',
  expenses: 'arrow-up',
  income: 'arrow-down',
  reports: 'file-text',
  insights: 'chart',
  station: 'settings',
  organization: 'organization',

  // Shifts
  'live-shift': 'pump',
  'business-days': 'calendar',
  history: 'clock',
  planning: 'calendar-range',

  // Inventory
  tanks: 'tank',
  'tank-variation': 'tank',
  'daily-dips': 'clipboard-check',
  decantations: 'truck',
  density: 'gauge',
  'product-stock': 'package',
  movements: 'arrow-left-right',
  reconciliations: 'scale',

  // Pricing
  fuels: 'droplet',
  products: 'package',

  // Customers
  customers: 'users',
  'credit-sales': 'credit-card',
  collections: 'wallet',
  vehicles: 'car',

  // Sales (quick entry)
  'product-sales': 'shopping-bag',

  // Suppliers
  purchases: 'cart',
  payments: 'wallet',

  // Accounts
  accounts: 'bank',
  'daily-cash-book': 'banknote',
  'day-book': 'calendar',
  transfers: 'arrow-left-right',

  // Expenses / Income
  'by-category': 'pie',

  // Station
  general: 'info',
  branding: 'palette',
  dispensers: 'dispenser',
  'payment-terminals': 'card',
  'shift-templates': 'clock',
  rules: 'sliders',
  'report-templates': 'layout',

  // Organization
  stations: 'map-pin',
  team: 'team',
  activity: 'activity',
  profile: 'user',
  'desktop-app': 'monitor',

  // Reports
  dssr: 'file-text',
  'attendant-handovers': 'clipboard',
  'shift-cash-variance': 'scale',
  'profit-loss': 'trending-up',
  ledgers: 'book-open',
  'sundry-debtors': 'users',
  'sundry-creditors': 'building',
  'debtors-payables': 'arrow-left-right',
  invoices: 'file',
  gst: 'percent',
  'gstr-1': 'percent',
  'gstr-3b': 'layers',
  'expense-register': 'receipt',
} as const satisfies Record<string, IconName>;

export type Concept = keyof typeof CONCEPT_ICON;
