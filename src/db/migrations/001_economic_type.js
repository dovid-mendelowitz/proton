// סוג כלכלי לכל תנועה ולכל קטגוריה (אפיון טכני, סעיף 11).
// - Transactions.economic_type: הסוג הכלכלי. מולא לתנועות קיימות מתוך השדות הישנים.
// - Transactions.classification_source: מאיפה הגיע הסוג (legacy / import / category / manual).
// - Categories.economic_type: קטגוריה כמו "חיוב כרטיס אשראי" קובעת את הסוג של התנועות שבה.
// - economic_patterns: מילות מפתח אישיות לזיהוי סוג (נטענות מהתבנית האישית, לא מהקוד).
//
// הטריגרים כאן נוצרים פעם אחת (לא בכל הפעלה) ופועלים לשני הכיוונים:
// מעבר לקטגוריה עם סוג כלכלי קובע את הסוג; יציאה ממנה מחזירה הכנסה/הוצאה רגילה,
// אלא אם הסוג נקבע ידנית.
const NEUTRAL = "'TRANSFER','CARD_SETTLEMENT','CASH_WITHDRAWAL','CASH_DEPOSIT','PREPAID_LOAD','LOAN_RECEIVED','LOAN_REPAYMENT','LOAN_GIVEN','LOAN_COLLECTED','BALANCE_ADJUSTMENT'"
const SAVING = "'SAVING_DEPOSIT','SAVING_WITHDRAWAL'"
const INCOME = "'INCOME','INCOME_ONE_TIME','REFUND'"

function legacyUpdateSql(typeExpr) {
  return `
    transaction_type = CASE
      WHEN ${typeExpr} IN (${NEUTRAL}) THEN 'Transfer'
      WHEN ${typeExpr} IN (${SAVING}) THEN 'Savings'
      WHEN ${typeExpr} IN (${INCOME}) THEN 'Income'
      ELSE 'Expense' END,
    is_budgetary = CASE WHEN ${typeExpr} IN (${NEUTRAL},${SAVING}) THEN 0 ELSE 1 END,
    is_maaser_obligated = CASE WHEN ${typeExpr} IN (${NEUTRAL},${SAVING}) THEN 0 ELSE is_maaser_obligated END`
}

function hasColumn(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)
}

module.exports = {
  version: 1,
  name: 'economic_type',
  legacyUpdateSql,
  up(db) {
    if (!hasColumn(db, 'Transactions', 'economic_type')) db.exec('ALTER TABLE Transactions ADD COLUMN economic_type TEXT')
    if (!hasColumn(db, 'Transactions', 'classification_source')) db.exec('ALTER TABLE Transactions ADD COLUMN classification_source TEXT')
    if (!hasColumn(db, 'Categories', 'economic_type')) db.exec('ALTER TABLE Categories ADD COLUMN economic_type TEXT')

    db.exec(`
      UPDATE Transactions SET
        economic_type = CASE
          WHEN settles_credit_card_id IS NOT NULL THEN 'CARD_SETTLEMENT'
          WHEN transaction_type = 'Income' THEN 'INCOME'
          WHEN transaction_type = 'Expense' THEN 'EXPENSE'
          WHEN transaction_type = 'Transfer' THEN 'TRANSFER'
          WHEN transaction_type = 'Savings' THEN 'SAVING_DEPOSIT'
          ELSE 'UNCLASSIFIED' END,
        classification_source = 'legacy'
      WHERE economic_type IS NULL;

      CREATE INDEX IF NOT EXISTS idx_tx_economic_type ON Transactions(economic_type);

      CREATE TABLE IF NOT EXISTS economic_patterns (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        keyword       TEXT NOT NULL,
        economic_type TEXT NOT NULL,
        account_type  TEXT,
        direction     TEXT CHECK(direction IN ('IN','OUT') OR direction IS NULL),
        UNIQUE(keyword, economic_type, account_type, direction)
      );

      CREATE TRIGGER IF NOT EXISTS trg_tx_category_economic_upd
      AFTER UPDATE OF category_id ON Transactions
      WHEN NEW.category_id IS NOT OLD.category_id AND COALESCE(NEW.classification_source,'') <> 'manual'
      BEGIN
        UPDATE Transactions SET
          economic_type = (SELECT economic_type FROM Categories WHERE id = NEW.category_id),
          classification_source = 'category',
          ${legacyUpdateSql('(SELECT economic_type FROM Categories WHERE id = NEW.category_id)')}
        WHERE id = NEW.id
          AND (SELECT economic_type FROM Categories WHERE id = NEW.category_id) IS NOT NULL;

        UPDATE Transactions SET
          economic_type = CASE WHEN (SELECT type FROM Categories WHERE id = NEW.category_id) = 'Income' THEN 'INCOME' ELSE 'EXPENSE' END,
          transaction_type = CASE WHEN (SELECT type FROM Categories WHERE id = NEW.category_id) = 'Income' THEN 'Income' ELSE 'Expense' END,
          is_budgetary = 1,
          classification_source = 'legacy'
        WHERE id = NEW.id
          AND OLD.classification_source = 'category'
          AND (SELECT economic_type FROM Categories WHERE id = NEW.category_id) IS NULL;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_tx_category_economic_ins
      AFTER INSERT ON Transactions
      WHEN NEW.category_id IS NOT NULL
        AND (SELECT economic_type FROM Categories WHERE id = NEW.category_id) IS NOT NULL
      BEGIN
        UPDATE Transactions SET
          economic_type = (SELECT economic_type FROM Categories WHERE id = NEW.category_id),
          classification_source = 'category',
          ${legacyUpdateSql('(SELECT economic_type FROM Categories WHERE id = NEW.category_id)')}
        WHERE id = NEW.id;
      END;
    `)
  },
}
