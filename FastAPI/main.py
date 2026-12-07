from contextlib import asynccontextmanager
from fastapi import FastAPI
from app.db import get_pool, close_pool
from app.routers import routing, map_data, vehicles, snow_event, export, operators, stats
from fastapi.middleware.cors import CORSMiddleware

#Open Database connection pool on startup and close it on shutdown
@asynccontextmanager
async def lifespan(app: FastAPI):
    await get_pool()
    yield
    await close_pool()

#Creates the application instance and sets the title and lifespan
app = FastAPI(title="Ops Map Dashboard API", lifespan=lifespan)

#Middle ware to allow cross-origin requests from the frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)

#Register the routers for the different endpoints
app.include_router(routing.router)
app.include_router(map_data.router)
app.include_router(vehicles.router)
app.include_router(operators.router)
app.include_router(export.router)
app.include_router(stats.router)

#Shows the application is running and healthy
@app.get("/health")
async def health():
    return {"status": "ok"}
