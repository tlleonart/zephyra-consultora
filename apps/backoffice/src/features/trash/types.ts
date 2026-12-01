export const ENTITY_TYPES = [
  'blogPosts',
  'teamMembers',
  'projects',
  'services',
  'clients',
  'alliances',
  'adminUsers',
] as const;

export type EntityType = (typeof ENTITY_TYPES)[number];

export interface TrashItem {
  _id: string;
  entityType: EntityType;
  name: string;
  deletedAt: number;
  deletedByName?: string;
}
