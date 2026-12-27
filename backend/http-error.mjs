export function bad(status,message,details={}){
  throw Object.assign(new Error(message),{status,...details});
}
