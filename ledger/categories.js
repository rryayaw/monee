import { failFields, parsePositiveId } from './errors.js';

export const CATEGORY_KINDS = new Set(['purchase', 'income']);
const MAX_NAME = 30;

const COLUMNS = 'id, kind, name, position, is_other';

function toCategory(row) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    position: row.position,
    isOther: row.is_other === 1,
  };
}

export function makeCategories(db) {
  const byId = (id) => {
    const row = db.prepare(`SELECT ${COLUMNS} FROM categories WHERE id = ?`).get(id);
    return row ? toCategory(row) : null;
  };

  const requireKind = (kind) => {
    if (!CATEGORY_KINDS.has(kind)) failFields({ kind: 'Choose Purchase or Income.' });
    return kind;
  };

  return {
    // Ordered as shown in the app: by position, with Other always last.
    list(kind) {
      const rows = kind
        ? db
            .prepare(`SELECT ${COLUMNS} FROM categories WHERE kind = ? ORDER BY is_other, position, id`)
            .all(requireKind(kind))
        : db.prepare(`SELECT ${COLUMNS} FROM categories ORDER BY kind DESC, is_other, position, id`).all();
      return rows.map(toCategory);
    },

    get(id) {
      return byId(parsePositiveId(id));
    },

    otherId(kind) {
      return db
        .prepare('SELECT id FROM categories WHERE kind = ? AND is_other = 1')
        .get(requireKind(kind)).id;
    },
  };
}
