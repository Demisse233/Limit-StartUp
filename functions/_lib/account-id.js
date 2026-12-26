// One canonical public/internal passport identifier. Gaps are allowed; IDs are never reused.
export async function allocateAccountId(env) {
 const row=await (env.PASSPORT_DB ?? env.DB).prepare('UPDATE account_id_sequence SET last_id=last_id+1 WHERE singleton=1 RETURNING last_id AS id').first();
 if(!row||!Number.isSafeInteger(row.id)||row.id<10001)throw Error('account_id_unavailable');
 return String(row.id);
}
