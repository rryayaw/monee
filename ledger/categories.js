import { InputError, failFields, parsePositiveId } from './errors.js';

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

  const requireCategory = (id) => {
    const category = byId(parsePositiveId(id));
    if (!category) throw new InputError('Category not found.');
    return category;
  };

  const validName = (name) => {
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (!clean) failFields({ name: 'Enter a category name.' });
    if (clean.length > MAX_NAME) failFields({ name: `Keep it to ${MAX_NAME} characters or fewer.` });
    return clean;
  };

  const assertUnique = (kind, name, exceptId = 0) => {
    const clash = db
      .prepare('SELECT id FROM categories WHERE kind = ? AND lower(name) = lower(?) AND id != ?')
      .get(kind, name, exceptId);
    if (clash) failFields({ name: `There's already a category called ${name}.` });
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

    create({ kind, name }) {
      requireKind(kind);
      const clean = validName(name);
      assertUnique(kind, clean);
      const { last } = db
        .prepare('SELECT COALESCE(MAX(position), 0) AS last FROM categories WHERE kind = ? AND is_other = 0')
        .get(kind);
      const res = db
        .prepare('INSERT INTO categories (kind, name, position, is_other) VALUES (?, ?, ?, 0)')
        .run(kind, clean, last + 1);
      return byId(Number(res.lastInsertRowid));
    },

    rename(id, name) {
      const category = requireCategory(id);
      if (category.isOther) throw new InputError('Other can’t be renamed.');
      const clean = validName(name);
      assertUnique(category.kind, clean, category.id);
      db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(clean, category.id);
      return byId(category.id);
    },

    // ids: every non-Other category of the kind, in the new order.
    reorder(kind, ids) {
      requireKind(kind);
      const current = db
        .prepare('SELECT id FROM categories WHERE kind = ? AND is_other = 0')
        .all(kind)
        .map((r) => r.id);
      const wanted = Array.isArray(ids) ? ids.map(parsePositiveId) : [];
      const same =
        wanted.length === current.length &&
        new Set(wanted).size === wanted.length &&
        wanted.every((id) => current.includes(id));
      if (!same) throw new InputError('Refresh your categories and try again.');
      const update = db.prepare('UPDATE categories SET position = ? WHERE id = ?');
      db.exec('BEGIN IMMEDIATE');
      try {
        wanted.forEach((id, i) => update.run(i + 1, id));
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return this.list(kind);
    },

    // Entries (deleted ones included, so Undo still works) and recurring items move to Other.
    remove(id) {
      const category = requireCategory(id);
      if (category.isOther) throw new InputError('Other can’t be removed.');
      const otherId = this.otherId(category.kind);
      db.exec('BEGIN IMMEDIATE');
      try {
        const moved = db
          .prepare('UPDATE entries SET category_id = ? WHERE category_id = ?')
          .run(otherId, category.id).changes;
        db.prepare('UPDATE recurring SET category_id = ? WHERE category_id = ?').run(otherId, category.id);
        db.prepare('DELETE FROM categories WHERE id = ?').run(category.id);
        db.exec('COMMIT');
        return { removed: category, movedEntries: Number(moved) };
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    otherId(kind) {
      return db
        .prepare('SELECT id FROM categories WHERE kind = ? AND is_other = 1')
        .get(requireKind(kind)).id;
    },
  };
}
