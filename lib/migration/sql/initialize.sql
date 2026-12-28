CREATE TABLE public.events (
	id uuid NOT NULL,
	"timestamp" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"action" int4 NOT NULL,
	entity int4 NOT NULL,
	entityid1 text NOT NULL,
	entityid2 text NULL,
	"user" text NULL,
	note text NULL,
	CONSTRAINT events_pkey PRIMARY KEY (id)
);
CREATE INDEX events_entityid1_idx ON public.events USING btree (entityid1);
CREATE INDEX events_timestamp_idx ON public.events USING btree ("timestamp");
CREATE INDEX events_user_idx ON public.events USING btree ("user");

CREATE TABLE public.folders (
	id text NOT NULL,
	parent text NULL,
	description text NOT NULL,
	personal bool DEFAULT false NOT NULL,
	userid text NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT folders_pkey PRIMARY KEY (id)
);
CREATE INDEX folders_parent_idx ON public.folders USING btree (parent);
CREATE INDEX folders_userid_idx ON public.folders USING btree (userid);

CREATE TABLE public."groups" (
	id text NOT NULL,
	description text NOT NULL,
	parent text NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT groups_pkey PRIMARY KEY (id)
);
CREATE INDEX groups_parent_idx ON public.groups USING btree (parent);

CREATE TABLE public.itemsdeleted (
	id text NOT NULL,
	folderid text NOT NULL,
	personal bool DEFAULT false NOT NULL,
	"type" text NULL,
	title text NOT NULL,
	kmsid uuid NULL,
	dek text NULL,
	kekversion text NULL,
	"data" text NOT NULL,
	dataiv text NOT NULL,
	dataauthtag text NOT NULL,
	algo text NULL,
	metadata text NULL,
	createdat timestamp(3) NOT NULL,
	updatedat timestamp(3) NOT NULL,
	deletedat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	accessedat timestamp(3) NULL,
	linkeditemid text NULL,
	enterprise bool DEFAULT false NOT NULL,
	CONSTRAINT itemsdeleted_pkey PRIMARY KEY (id)
);

CREATE TABLE public.itemtypes (
	id uuid NOT NULL,
	description text NOT NULL,
	icon text NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT itemtypes_pkey PRIMARY KEY (id)
);

CREATE TABLE public.kms (
	id uuid NOT NULL,
	"type" int4 NOT NULL,
	description text NOT NULL,
	config text NULL,
	active bool DEFAULT false NOT NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT kms_pkey PRIMARY KEY (id)
);

CREATE TABLE public.onetimetokens (
	id uuid NOT NULL,
	"token" text NOT NULL,
	"type" int4 DEFAULT 0 NULL,
	expiresat timestamp(3) NOT NULL,
	"scope" int4 DEFAULT 0 NULL,
	userid text NULL,
	kmsid uuid NULL,
	dek text NULL,
	kekversion text NULL,
	"data" text NULL,
	dataiv text NULL,
	dataauthtag text NULL,
	itemid text NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT onetimetokens_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX onetimetokens_token_key ON public.onetimetokens USING btree (token);

CREATE TABLE public.users (
	id text NOT NULL,
	login text NOT NULL,
	lastname text NOT NULL,
	firstname text NULL,
	authmethod text NOT NULL,
	locale text NOT NULL,
	email text NOT NULL,
	secret text NOT NULL,
	secretexpiresat timestamp(3) NOT NULL,
	personalsecret text NULL,
	personalkey text NULL,
	personalseed text NULL,
	active bool DEFAULT true NOT NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT users_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX users_login_key ON public.users USING btree (login);

CREATE TABLE public.usersdeleted (
	id text NOT NULL,
	login text NOT NULL,
	lastname text NOT NULL,
	firstname text NULL,
	authmethod text NOT NULL,
	locale text NOT NULL,
	email text NOT NULL,
	secret text NOT NULL,
	secretexpiresat timestamp(3) NOT NULL,
	personalsecret text NULL,
	personalkey text NULL,
	personalseed text NULL,
	active bool DEFAULT true NOT NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT usersdeleted_pkey PRIMARY KEY (id)
);

CREATE TABLE public.apikeys (
	id uuid NOT NULL,
	secret text NOT NULL,
	secretiv text NULL,
	secretauthtag text NULL,
	algorithm text NOT NULL,
	kmsid text NOT NULL,
	dek text NULL,
	kekversion text NULL,
	description text NULL,
	userid text NOT NULL,
	expiresat timestamp(3) NOT NULL,
	active bool NOT NULL,
	ipwhitelist text NULL,
	timewhitelist text NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	lastusedat timestamp(3) NULL,
	CONSTRAINT apikeys_pkey PRIMARY KEY (id),
	CONSTRAINT apikeys_userid_fkey FOREIGN KEY (userid) REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE public.folderspermissions (
	id uuid NOT NULL,
	folderid text NOT NULL,
	groupid text NOT NULL,
	"read" bool NOT NULL,
	"write" bool NOT NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT folderspermissions_pkey PRIMARY KEY (id),
	CONSTRAINT folderspermissions_folderid_fkey FOREIGN KEY (folderid) REFERENCES public.folders(id) ON DELETE RESTRICT ON UPDATE CASCADE,
	CONSTRAINT folderspermissions_groupid_fkey FOREIGN KEY (groupid) REFERENCES public."groups"(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX folderspermissions_folderid_idx ON public.folderspermissions USING btree (folderid);
CREATE INDEX folderspermissions_groupid_idx ON public.folderspermissions USING btree (groupid);

CREATE TABLE public.groupsmembers (
	id uuid NOT NULL,
	userid text NOT NULL,
	groupid text NOT NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	CONSTRAINT groupsmembers_pkey PRIMARY KEY (id),
	CONSTRAINT groupsmembers_groupid_fkey FOREIGN KEY (groupid) REFERENCES public."groups"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
	CONSTRAINT groupsmembers_userid_fkey FOREIGN KEY (userid) REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX groupsmembers_groupid_idx ON public.groupsmembers USING btree (groupid);
CREATE INDEX groupsmembers_userid_idx ON public.groupsmembers USING btree (userid);

CREATE TABLE public.items (
	id text NOT NULL,
	folderid text NOT NULL,
	personal bool DEFAULT false NOT NULL,
	"type" uuid NULL,
	title text NOT NULL,
	kmsid uuid NULL,
	dek text NULL,
	kekversion text NULL,
	"data" text NOT NULL,
	dataiv text NOT NULL,
	dataauthtag text NOT NULL,
	algo text NULL,
	metadata text NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	updatedat timestamp(3) NOT NULL,
	accessedat timestamp(3) NULL,
	linkeditemid text NULL,
	enterprise bool DEFAULT false NOT NULL,
	CONSTRAINT items_pkey PRIMARY KEY (id),
	CONSTRAINT items_folderid_fkey FOREIGN KEY (folderid) REFERENCES public.folders(id) ON DELETE RESTRICT ON UPDATE CASCADE,
	CONSTRAINT items_kmsid_fkey FOREIGN KEY (kmsid) REFERENCES public.kms(id) ON DELETE RESTRICT ON UPDATE CASCADE,
	CONSTRAINT items_linkeditemid_fkey FOREIGN KEY (linkeditemid) REFERENCES public.items(id) ON DELETE RESTRICT ON UPDATE CASCADE,
	CONSTRAINT items_type_fkey FOREIGN KEY ("type") REFERENCES public.itemtypes(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX items_folderid_idx ON public.items USING btree (folderid);
CREATE INDEX items_linkeditemid_idx ON public.items USING btree (linkeditemid);

CREATE TABLE public.itemsedata (
	itemid text NOT NULL,
	userid text NOT NULL,
	kmsid uuid NULL,
	dek text NULL,
	kekversion text NULL,
	"data" text NOT NULL,
	dataiv text NOT NULL,
	dataauthtag text NOT NULL,
	algo text NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT itemsedata_pkey PRIMARY KEY (itemid),
	CONSTRAINT itemsedata_itemid_fkey FOREIGN KEY (itemid) REFERENCES public.items(id) ON DELETE RESTRICT ON UPDATE CASCADE,
	CONSTRAINT itemsedata_kmsid_fkey FOREIGN KEY (kmsid) REFERENCES public.kms(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE public.itemsfav (
	id uuid NOT NULL,
	userid text NOT NULL,
	itemid text NOT NULL,
	createdat timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT itemsfav_pkey PRIMARY KEY (id),
	CONSTRAINT itemsfav_itemid_fkey FOREIGN KEY (itemid) REFERENCES public.items(id) ON DELETE RESTRICT ON UPDATE CASCADE,
	CONSTRAINT itemsfav_userid_fkey FOREIGN KEY (userid) REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX itemsfav_itemid_idx ON public.itemsfav USING btree (itemid);
CREATE INDEX itemsfav_userid_idx ON public.itemsfav USING btree (userid);

CREATE TABLE public.itemsfts (
	id text NOT NULL,
	fts_vectorfull tsvector NULL,
	fts_vectoritem tsvector NULL,
	CONSTRAINT itemsfts_pkey PRIMARY KEY (id),
	CONSTRAINT itemsfts_id_fkey FOREIGN KEY (id) REFERENCES public.items(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE public.usersettings (
	id uuid NOT NULL,
	userid text NOT NULL,
	setting text NOT NULL,
	value text NOT NULL,
	CONSTRAINT usersettings_pkey PRIMARY KEY (id),
	CONSTRAINT usersettings_userid_fkey FOREIGN KEY (userid) REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE public.schema_version (
	"version" int4 NOT NULL
);