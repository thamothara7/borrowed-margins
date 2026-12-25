export function bad(status,message){
  throw Object.assign(new Error(message),{status});
}
