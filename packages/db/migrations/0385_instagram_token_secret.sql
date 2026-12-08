-- deploy-safe: the new check allows every name the old one did, and the running version writes only those
ALTER TABLE "instance_secrets" DROP CONSTRAINT "instance_secrets_name";--> statement-breakpoint
ALTER TABLE "instance_secrets" ADD CONSTRAINT "instance_secrets_name" CHECK ("instance_secrets"."name" in ('typesafe', 'giphy', 'speech', 'github_app', 'connector_apps', 'instagram_token'));