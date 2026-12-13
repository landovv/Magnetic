/** Discord application that owns Magnetic's Rich Presence.
 *
 *  Every install shares this one application, so listeners never have to create
 *  their own: they only flip the switch in Settings. The ID is public (it is not
 *  a secret), and the name and icon shown in Discord come from the application
 *  registered in the Developer Portal.
 *
 *  Fill this once with the Application ID of the "Magnetic" Discord app. */
export const DISCORD_APP_ID = "1578824004427448362";
