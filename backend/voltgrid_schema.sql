--
-- PostgreSQL database dump
--

\restrict mcmGeIWefFbTcXgIS9sUIj4CyLvfTfg91PjLcpqrPjpPjjus2cTtDtIzTDr15XS

-- Dumped from database version 19.0
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activities (
    id bigint NOT NULL,
    description text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: activities_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.activities ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.activities_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: charging_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.charging_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_uid text,
    station_id text NOT NULL,
    slot_id text NOT NULL,
    vehicle_id text,
    vehicle_name text NOT NULL,
    is_custom_vehicle boolean DEFAULT false NOT NULL,
    spec_verification_status text,
    battery_capacity_kwh numeric(7,2),
    start_soc_pct numeric(5,2) NOT NULL,
    battery_pct numeric(5,2) NOT NULL,
    target_pct numeric(5,2) NOT NULL,
    energy_delivered_kwh numeric(9,3) DEFAULT 0 NOT NULL,
    requested_power_kw numeric(7,2),
    vehicle_max_kw numeric(7,2),
    port_max_kw numeric(7,2),
    grid_allocated_kw numeric(7,2),
    nominal_power_kw numeric(7,2) DEFAULT 0 NOT NULL,
    current_power_kw numeric(7,2) DEFAULT 0 NOT NULL,
    priority text NOT NULL,
    departure_time text NOT NULL,
    duration_seconds integer DEFAULT 0 NOT NULL,
    estimated_minutes_remaining integer,
    connector text NOT NULL,
    pricing_per_kwh numeric(8,2),
    cost_sofar numeric(10,2) DEFAULT 0 NOT NULL,
    status text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    min_viable_power_kw numeric(7,2),
    pause_reason text,
    CONSTRAINT charging_sessions_battery_capacity_kwh_check CHECK (((battery_capacity_kwh IS NULL) OR (battery_capacity_kwh > (0)::numeric))),
    CONSTRAINT charging_sessions_battery_pct_check CHECK (((battery_pct >= (0)::numeric) AND (battery_pct <= (100)::numeric))),
    CONSTRAINT charging_sessions_check CHECK ((((target_pct >= (0)::numeric) AND (target_pct <= (100)::numeric)) AND (target_pct > start_soc_pct))),
    CONSTRAINT charging_sessions_cost_sofar_check CHECK ((cost_sofar >= (0)::numeric)),
    CONSTRAINT charging_sessions_current_power_kw_check CHECK ((current_power_kw >= (0)::numeric)),
    CONSTRAINT charging_sessions_duration_seconds_check CHECK ((duration_seconds >= 0)),
    CONSTRAINT charging_sessions_energy_delivered_kwh_check CHECK ((energy_delivered_kwh >= (0)::numeric)),
    CONSTRAINT charging_sessions_estimated_minutes_remaining_check CHECK (((estimated_minutes_remaining IS NULL) OR (estimated_minutes_remaining >= 0))),
    CONSTRAINT charging_sessions_grid_allocated_kw_check CHECK (((grid_allocated_kw IS NULL) OR (grid_allocated_kw >= (0)::numeric))),
    CONSTRAINT charging_sessions_min_viable_power_kw_check CHECK (((min_viable_power_kw IS NULL) OR (min_viable_power_kw >= (0)::numeric))),
    CONSTRAINT charging_sessions_nominal_power_kw_check CHECK ((nominal_power_kw >= (0)::numeric)),
    CONSTRAINT charging_sessions_port_max_kw_check CHECK (((port_max_kw IS NULL) OR (port_max_kw >= (0)::numeric))),
    CONSTRAINT charging_sessions_pricing_per_kwh_check CHECK (((pricing_per_kwh IS NULL) OR (pricing_per_kwh >= (0)::numeric))),
    CONSTRAINT charging_sessions_priority_check CHECK ((priority = ANY (ARRAY['URGENT'::text, 'HIGH'::text, 'NORMAL'::text, 'FLEXIBLE'::text]))),
    CONSTRAINT charging_sessions_requested_power_kw_check CHECK (((requested_power_kw IS NULL) OR (requested_power_kw >= (0)::numeric))),
    CONSTRAINT charging_sessions_start_soc_pct_check CHECK (((start_soc_pct >= (0)::numeric) AND (start_soc_pct <= (100)::numeric))),
    CONSTRAINT charging_sessions_vehicle_max_kw_check CHECK (((vehicle_max_kw IS NULL) OR (vehicle_max_kw >= (0)::numeric))),
    CONSTRAINT chk_charging_sessions_status CHECK ((status = ANY (ARRAY['CHARGING'::text, 'THROTTLED'::text, 'PAUSED'::text, 'COMPLETED'::text, 'STOPPED'::text])))
);


--
-- Name: ev_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ev_queue (
    id text NOT NULL,
    station_id text NOT NULL,
    slot_id text,
    vehicle_name text NOT NULL,
    license_plate text,
    battery_pct numeric(5,2) NOT NULL,
    target_pct numeric(5,2) NOT NULL,
    departure_time text NOT NULL,
    time_remaining_minutes integer,
    priority text NOT NULL,
    priority_reason text,
    nominal_power_kw numeric(7,2) NOT NULL,
    current_power_kw numeric(7,2) NOT NULL,
    throttled boolean DEFAULT false NOT NULL,
    status text NOT NULL,
    connector text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ev_queue_battery_pct_check CHECK (((battery_pct >= (0)::numeric) AND (battery_pct <= (100)::numeric))),
    CONSTRAINT ev_queue_check CHECK ((((target_pct >= (0)::numeric) AND (target_pct <= (100)::numeric)) AND (target_pct >= battery_pct))),
    CONSTRAINT ev_queue_current_power_kw_check CHECK ((current_power_kw >= (0)::numeric)),
    CONSTRAINT ev_queue_nominal_power_kw_check CHECK ((nominal_power_kw >= (0)::numeric)),
    CONSTRAINT ev_queue_priority_check CHECK ((priority = ANY (ARRAY['URGENT'::text, 'HIGH'::text, 'NORMAL'::text, 'FLEXIBLE'::text]))),
    CONSTRAINT ev_queue_status_check CHECK ((status = ANY (ARRAY['CHARGING'::text, 'FAST CHARGING'::text, 'THROTTLED (GRID RELIEF)'::text, 'QUEUED'::text, 'COMPLETED'::text]))),
    CONSTRAINT ev_queue_time_remaining_minutes_check CHECK (((time_remaining_minutes IS NULL) OR (time_remaining_minutes >= 0)))
);


--
-- Name: events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.events (
    id text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    display_time text NOT NULL,
    type text NOT NULL,
    source text NOT NULL,
    message text NOT NULL,
    CONSTRAINT events_type_check CHECK ((type = ANY (ARRAY['CRITICAL'::text, 'WARNING'::text, 'SUCCESS'::text, 'INFO'::text])))
);


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    filename text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: station_slots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.station_slots (
    id text NOT NULL,
    station_id text NOT NULL,
    connector text NOT NULL,
    connector_type text NOT NULL,
    rated_power_kw numeric(7,2) NOT NULL,
    status text NOT NULL,
    vehicle text,
    battery_pct numeric(5,2),
    allocated_power_kw numeric(7,2) DEFAULT 0 NOT NULL,
    priority text,
    departure_time text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT station_slots_allocated_power_kw_check CHECK ((allocated_power_kw >= (0)::numeric)),
    CONSTRAINT station_slots_battery_pct_check CHECK (((battery_pct IS NULL) OR ((battery_pct >= (0)::numeric) AND (battery_pct <= (100)::numeric)))),
    CONSTRAINT station_slots_connector_type_check CHECK ((connector_type = ANY (ARRAY['CCS2'::text, 'Type 2'::text, 'CHAdeMO'::text]))),
    CONSTRAINT station_slots_priority_check CHECK (((priority IS NULL) OR (priority = ANY (ARRAY['URGENT'::text, 'HIGH'::text, 'NORMAL'::text, 'FLEXIBLE'::text])))),
    CONSTRAINT station_slots_rated_power_kw_check CHECK ((rated_power_kw > (0)::numeric)),
    CONSTRAINT station_slots_status_check CHECK ((status = ANY (ARRAY['AVAILABLE'::text, 'OCCUPIED'::text, 'MAINTENANCE'::text])))
);


--
-- Name: stations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stations (
    id text NOT NULL,
    name text NOT NULL,
    area text NOT NULL,
    location text NOT NULL,
    address text NOT NULL,
    city text NOT NULL,
    is_demo_location boolean DEFAULT true NOT NULL,
    latitude double precision,
    longitude double precision,
    distance_km numeric(6,2),
    rating numeric(3,2),
    operator text NOT NULL,
    total_slots integer NOT NULL,
    available_slots integer NOT NULL,
    occupied_slots integer NOT NULL,
    maintenance_slots integer NOT NULL,
    max_power_kw numeric(7,2) NOT NULL,
    connector_types jsonb DEFAULT '[]'::jsonb NOT NULL,
    pricing_per_kwh numeric(8,2),
    status text NOT NULL,
    substation_id text NOT NULL,
    grid_zone text NOT NULL,
    current_grid_demand text NOT NULL,
    image text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stations_available_slots_check CHECK ((available_slots >= 0)),
    CONSTRAINT stations_check CHECK ((((available_slots + occupied_slots) + maintenance_slots) <= total_slots)),
    CONSTRAINT stations_current_grid_demand_check CHECK ((current_grid_demand = ANY (ARRAY['NORMAL'::text, 'HIGH'::text, 'CRITICAL'::text]))),
    CONSTRAINT stations_distance_km_check CHECK (((distance_km IS NULL) OR (distance_km >= (0)::numeric))),
    CONSTRAINT stations_latitude_check CHECK (((latitude IS NULL) OR ((latitude >= ('-90'::integer)::double precision) AND (latitude <= (90)::double precision)))),
    CONSTRAINT stations_longitude_check CHECK (((longitude IS NULL) OR ((longitude >= ('-180'::integer)::double precision) AND (longitude <= (180)::double precision)))),
    CONSTRAINT stations_maintenance_slots_check CHECK ((maintenance_slots >= 0)),
    CONSTRAINT stations_max_power_kw_check CHECK ((max_power_kw > (0)::numeric)),
    CONSTRAINT stations_occupied_slots_check CHECK ((occupied_slots >= 0)),
    CONSTRAINT stations_pricing_per_kwh_check CHECK (((pricing_per_kwh IS NULL) OR (pricing_per_kwh >= (0)::numeric))),
    CONSTRAINT stations_rating_check CHECK (((rating IS NULL) OR ((rating >= (0)::numeric) AND (rating <= (5)::numeric)))),
    CONSTRAINT stations_status_check CHECK ((status = ANY (ARRAY['OPTIMAL'::text, 'HIGH_LOAD'::text, 'THROTTLED'::text, 'OFFLINE'::text]))),
    CONSTRAINT stations_total_slots_check CHECK ((total_slots >= 0))
);


--
-- Name: telemetry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.telemetry (
    id bigint NOT NULL,
    voltage numeric(7,2) NOT NULL,
    current numeric(7,2) NOT NULL,
    temperature numeric(6,2),
    action text NOT NULL,
    transformer_utilization numeric(6,2) NOT NULL,
    feeder_limit_a numeric(6,2) DEFAULT 400 NOT NULL,
    frequency numeric(6,3),
    is_stress_simulated boolean DEFAULT false NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    substation_id text,
    feeder_current_a numeric(7,2),
    headroom_a numeric(7,2),
    overload_a numeric(7,2),
    aggregate_demand_kw numeric(9,2),
    aggregate_allocated_kw numeric(9,2),
    aggregate_delivered_kw numeric(9,2),
    CONSTRAINT telemetry_action_check CHECK ((action = ANY (ARRAY['NORMAL'::text, 'THROTTLE_POWER'::text]))),
    CONSTRAINT telemetry_aggregate_allocated_kw_check CHECK (((aggregate_allocated_kw IS NULL) OR (aggregate_allocated_kw >= (0)::numeric))),
    CONSTRAINT telemetry_aggregate_delivered_kw_check CHECK (((aggregate_delivered_kw IS NULL) OR (aggregate_delivered_kw >= (0)::numeric))),
    CONSTRAINT telemetry_aggregate_demand_kw_check CHECK (((aggregate_demand_kw IS NULL) OR (aggregate_demand_kw >= (0)::numeric))),
    CONSTRAINT telemetry_current_check CHECK ((current >= (0)::numeric)),
    CONSTRAINT telemetry_feeder_current_a_check CHECK (((feeder_current_a IS NULL) OR (feeder_current_a >= (0)::numeric))),
    CONSTRAINT telemetry_feeder_limit_a_check CHECK ((feeder_limit_a > (0)::numeric)),
    CONSTRAINT telemetry_frequency_check CHECK (((frequency IS NULL) OR (frequency >= (0)::numeric))),
    CONSTRAINT telemetry_headroom_a_check CHECK (((headroom_a IS NULL) OR (headroom_a >= (0)::numeric))),
    CONSTRAINT telemetry_overload_a_check CHECK (((overload_a IS NULL) OR (overload_a >= (0)::numeric))),
    CONSTRAINT telemetry_transformer_utilization_check CHECK ((transformer_utilization >= (0)::numeric)),
    CONSTRAINT telemetry_voltage_check CHECK ((voltage >= (0)::numeric))
);


--
-- Name: telemetry_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.telemetry ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.telemetry_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    uid text NOT NULL,
    name text DEFAULT 'EV Driver'::text NOT NULL,
    email text NOT NULL,
    role text DEFAULT 'user'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['user'::text, 'admin'::text])))
);


--
-- Name: activities activities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_pkey PRIMARY KEY (id);


--
-- Name: charging_sessions charging_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.charging_sessions
    ADD CONSTRAINT charging_sessions_pkey PRIMARY KEY (id);


--
-- Name: ev_queue ev_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ev_queue
    ADD CONSTRAINT ev_queue_pkey PRIMARY KEY (id);


--
-- Name: events events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (filename);


--
-- Name: station_slots station_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.station_slots
    ADD CONSTRAINT station_slots_pkey PRIMARY KEY (station_id, id);


--
-- Name: stations stations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stations
    ADD CONSTRAINT stations_pkey PRIMARY KEY (id);


--
-- Name: telemetry telemetry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.telemetry
    ADD CONSTRAINT telemetry_pkey PRIMARY KEY (id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (uid);


--
-- Name: idx_activities_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_activities_created_at ON public.activities USING btree (created_at DESC);


--
-- Name: idx_charging_sessions_active_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_charging_sessions_active_status ON public.charging_sessions USING btree (is_active, status);


--
-- Name: idx_charging_sessions_user_started; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_charging_sessions_user_started ON public.charging_sessions USING btree (user_uid, started_at DESC);


--
-- Name: idx_ev_queue_bay; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ev_queue_bay ON public.ev_queue USING btree (station_id, slot_id);


--
-- Name: idx_ev_queue_station_priority; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ev_queue_station_priority ON public.ev_queue USING btree (station_id, priority);


--
-- Name: idx_events_occurred_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_events_occurred_at ON public.events USING btree (occurred_at DESC);


--
-- Name: idx_station_slots_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_station_slots_status ON public.station_slots USING btree (station_id, status);


--
-- Name: idx_stations_city; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stations_city ON public.stations USING btree (city);


--
-- Name: idx_stations_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stations_status ON public.stations USING btree (status);


--
-- Name: idx_telemetry_recorded_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_telemetry_recorded_at ON public.telemetry USING btree (recorded_at DESC);


--
-- Name: uq_charging_sessions_active_bay; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_charging_sessions_active_bay ON public.charging_sessions USING btree (station_id, slot_id) WHERE (is_active = true);


--
-- Name: charging_sessions charging_sessions_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.charging_sessions
    ADD CONSTRAINT charging_sessions_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.stations(id) ON DELETE RESTRICT;


--
-- Name: charging_sessions charging_sessions_user_uid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.charging_sessions
    ADD CONSTRAINT charging_sessions_user_uid_fkey FOREIGN KEY (user_uid) REFERENCES public.users(uid) ON DELETE SET NULL;


--
-- Name: ev_queue ev_queue_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ev_queue
    ADD CONSTRAINT ev_queue_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.stations(id) ON DELETE CASCADE;


--
-- Name: charging_sessions fk_charging_sessions_bay; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.charging_sessions
    ADD CONSTRAINT fk_charging_sessions_bay FOREIGN KEY (station_id, slot_id) REFERENCES public.station_slots(station_id, id) ON DELETE RESTRICT;


--
-- Name: ev_queue fk_ev_queue_slot; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ev_queue
    ADD CONSTRAINT fk_ev_queue_slot FOREIGN KEY (station_id, slot_id) REFERENCES public.station_slots(station_id, id) ON DELETE SET NULL (slot_id);


--
-- Name: station_slots station_slots_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.station_slots
    ADD CONSTRAINT station_slots_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.stations(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict mcmGeIWefFbTcXgIS9sUIj4CyLvfTfg91PjLcpqrPjpPjjus2cTtDtIzTDr15XS

