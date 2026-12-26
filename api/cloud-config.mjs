import {json,publicCloudConfig} from '../backend/cloud-config.mjs';
export default {fetch:request=>request.method==='GET'?json(publicCloudConfig()):json({error:'Method not allowed.'},405)};
