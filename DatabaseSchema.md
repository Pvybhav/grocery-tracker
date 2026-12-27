# Local database schema

The mobile app uses `grocery-tracker.db`, opened through Expo SQLite. The first migration creates schema version 1 and enables SQLite foreign keys. Migration SQL is in `apps/mobile/src/database/migrations`.

| Table                              | Purpose                                       | Key relationships                              |
| ---------------------------------- | --------------------------------------------- | ---------------------------------------------- |
| `users`                            | Locally known user records                    | Primary key `id`                               |
| `households`                       | Household metadata                            | Owner references `users`                       |
| `household_members`                | Household membership and role                 | Composite key; references households and users |
| `grocery_items`                    | Household item catalog and current unit price | References households                          |
| `inventory_batches`                | Quantity and expiry lots                      | References grocery items                       |
| `stock_transactions`               | Inventory adjustment history                  | References households, items, optional batch   |
| `shopping_lists`                   | Household list metadata                       | References households                          |
| `shopping_list_items`              | Individual list entries                       | References list and optional catalog item      |
| `reminder_settings`                | Reminder preferences                          | References household and optional item         |
| `notifications`                    | Locally stored notification records           | References households                          |
| `outbox`                           | Durable transactional write queue             | Entity type/ID; JSON payload and base revision |
| `sync_cursors`                     | Incremental-sync checkpoints                  | Unique household scope                         |
| `sync_conflicts`                   | Local/remote versions awaiting choice         | Entity type, ID, and household                 |
| `device_sync_states`               | Per-device sync metadata                      | Unique device ID                               |
| `sync_entity_revisions`            | Last applied remote revision                  | Entity type and ID                             |
| `sync_runtime`                     | Outbox suppression during remote apply        | Singleton row                                  |
| `recurring_notification_schedules` | Device-local restock reminders                | Grocery item                                   |

Mobile-generated entity identifiers are UUID strings. SQLite outbox mutation IDs are random 128-bit hex values; household/user identifiers originate from the server. Timestamps are ISO-8601 text. Foreign keys and indexes are declared with the migration. Repositories are defined in `apps/mobile/src/database/repositories/interfaces.ts`; feature implementations should be added alongside their feature rather than in UI components.

Inventory restocks create separate `inventory_batches` with optional expiration dates and storage locations. `grocery_items.current_unit_price` stores the last purchase price the user chose to keep as the item's current price. `stock_transactions` record each restock and consumption, with negative change amounts for stock used. Shopping purchases also store their unit price on the restock transaction so reports retain each expense when a list item is unchecked or purchased again. Consumption updates the batch and inserts its transaction in a single SQLite transaction; insufficient stock is rejected without changing either record. Inventory rows are scoped to the current household.

Schema version 2 adds household/name and item/date indexes for inventory lookups. Schema version 3 adds a per-item reminder uniqueness index and a local expiry schedule ledger keyed by inventory batch. Version 4 adds low-stock thresholds, recurring reminder intervals, and checked-item price/timestamp fields. Version 5 adds revision-aware outbox triggers and entity revision metadata. Version 6 adds household-scoped conflict indexes and an indexed household lookup for outbox payloads. Outbox triggers cover item, batch, stock transaction, list, list item, and reminder-setting writes. Remote apply suppresses the triggers within the same SQLite transaction to prevent sync echo.

Schema version 9 adds a nullable current unit price to pantry items and syncs it through grocery-item outbox records. Schema version 10 records shopping purchase prices on stock transactions and backfills prices for currently checked purchases. To add a schema change, append a migration with the next integer version. Do not edit migrations that may already have shipped.
