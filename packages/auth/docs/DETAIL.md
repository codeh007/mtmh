After installation, open the normal DSH launch URL as the Host owner. While authentication is inactive, open **Settings → Access control** or `/auth/manage`; the first account becomes the administrator. Use a unique password with 12–128 characters. After setup, sign in at `/auth/login`.

![Account management with one administrator and one member](preview.png)

In **Settings → Access control**, enter the recipient’s email and choose **Create invitation**. Send the code privately; it is shown once and works once within 24 hours. You can revoke unused codes. The recipient selects **Use an invitation** at `/auth/login` and sets a password. This does not verify email ownership or recover existing accounts.

**Sign out** ends one login. **Change password** requires your current password and ends all logins. The administrator can disable or re-enable members; re-enabling requires a new sign-in. Members whose initial passwords were set by an administrator before upgrading remain locked, with their emails reserved.

On stock DSH, members can browse model and provider catalogs, follow workspaces and list commands, but cannot create or use sessions or approve actions. Removal restores native access and keeps the account records. Embedded hosts may provide private workspaces and prevent removal of the only authentication provider.
