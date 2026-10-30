// Labels reserved for absent/deleted identities cannot be claimed by users.
export function isValidNickname(value) {
 if(typeof value!=='string')return false;
 const name=value.normalize('NFKC').trim();
 if(name.length<1||name.length>24||/[\p{Cc}\p{Cf}]/u.test(name))return false;
 const key=name.toLowerCase().replace(/[\s_\-.]+/g,'');
 return !new Set(['null','undefined','nil','none','anonymous','deleteduser','userdeleted','用户已注销','已注销用户','已注销','匿名用户']).has(key);
}
