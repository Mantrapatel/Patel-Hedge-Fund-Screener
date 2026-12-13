import {sqliteTable,text,integer,index} from 'drizzle-orm/sqlite-core';
export const observations=sqliteTable('research_observations',{
 id:text('id').primaryKey(),symbol:text('symbol').notNull(),capturedAt:text('captured_at').notNull(),rulesVersion:text('rules_version').notNull(),status:text('status').notNull(),payload:text('payload').notNull(),updatedAt:text('updated_at').notNull()
},t=>[index('research_symbol_status').on(t.symbol,t.status),index('research_capture').on(t.capturedAt)]);
export const scans=sqliteTable('scan_sessions',{
 id:text('id').primaryKey(),expires:integer('expires').notNull(),used:integer('used').notNull(),readCount:integer('read_count').notNull(),total:integer('total').notNull(),lease:text('lease'),lockedUntil:integer('locked_until').notNull()
},t=>[index('scan_expiry').on(t.expires)]);
export const scanRows=sqliteTable('scan_rows',{
 id:text('id').primaryKey(),session:text('session').notNull().references(()=>scans.id,{onDelete:'cascade'}),position:integer('position').notNull(),payload:text('payload').notNull()
},t=>[index('scan_row_position').on(t.session,t.position)]);
export const scanBatches=sqliteTable('scan_batches',{
 id:text('id').primaryKey(),session:text('session').notNull().references(()=>scans.id,{onDelete:'cascade'}),payload:text('payload').notNull()
});
