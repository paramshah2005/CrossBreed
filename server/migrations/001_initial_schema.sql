-- Crossbreed PostgreSQL Schema
-- Migration: 001_initial_schema.sql

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Projects table (main aggregate root)
CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    description TEXT,
    brief TEXT,
    genome JSONB NOT NULL,
    parents JSONB[] NOT NULL DEFAULT '{}',
    children JSONB[] NOT NULL DEFAULT '{}',
    generations JSONB[] NOT NULL DEFAULT '{}',
    revisions JSONB[] NOT NULL DEFAULT '{}',
    analysis_records JSONB[] NOT NULL DEFAULT '{}',
    image_references JSONB[] NOT NULL DEFAULT '{}',
    breeding_controls JSONB,
    trait_locks JSONB,
    tags VARCHAR(50)[] NOT NULL DEFAULT '{}',
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE
);

-- Create indexes for better query performance
CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_created_at ON projects(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_is_sample ON projects(is_sample);
CREATE INDEX IF NOT EXISTS idx_projects_tags ON projects USING GIN(tags);
CREATE INDEX IF NOT EXISTS idx_projects_genome ON projects USING GIN(genome);

-- Function to automatically update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Trigger to automatically update updated_at
CREATE TRIGGER update_projects_updated_at
    BEFORE UPDATE ON projects
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- Insert sample data if needed (optional)
-- INSERT INTO projects (name, description, brief, genome, is_sample) VALUES (...);