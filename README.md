# Smart Resume Screener

An AI-powered recruitment application that parses PDF/Text resumes, extracts candidate details (skills, experience, education), and calculates a 1-10 match score against a job description using Google Gemini.

## System Architecture

1. **Frontend Dashboard**: Responsive HTML/CSS user interface to upload resumes and view candidate shortlists.
2. **Backend Engine**: Node.js & Express REST API handling file uploads, text parsing, database integration, and LLM communication.
3. **Data Parsing & Storage**: `pdf-parse` converts raw PDF resumes to text[cite: 1]. Parsed candidate profiles are persisted using SQLite3[cite: 1].
4. **LLM Engine**: Google Gemini (`gemini-2.5-flash`) extracts structured JSON metadata, evaluates candidate fit (1-10 scale), and provides technical justifications[cite: 1].

## Core Prompt Used

```text
Compare the following resume with this job description and rate fit on 1-10 with justification.
Extract candidate_name, skills, experience, and education in structured JSON format.